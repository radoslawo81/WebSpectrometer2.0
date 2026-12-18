#!/usr/bin/env python3
"""Player One camera bridge for WebSpectrometer2.0.

Opens a Player One astronomy camera (e.g. Neptune-M) through the vendor SDK and streams raw
16-bit frames to the web app over a WebSocket on localhost. The web app sends the ROI
(sensor rows of the spectrum strip), exposure, gain and offset; only those rows are read out,
which keeps the frame rate high and the data small.

Standard library only (ctypes + asyncio). Needs the Player One Camera SDK for macOS and libusb
(`brew install libusb`); see bridge/README.md or run bridge/setup_mac.sh.

Protocol
  client -> bridge (text, JSON):
    {"cmd": "roi", "y": <first row>, "h": <rows>}          h = 0: full frame
    {"cmd": "set", "exposureUs": n, "gain": n, "offset": n, "autoExposure": bool}  (any subset)
  bridge -> client:
    text  {"type": "info", ...camera properties and current settings...}
    text  {"type": "error", "message": "..."}
    binary frame: 16-byte header (little endian) + width*height uint16 LE pixels
          u32 magic 'POAF', u16 width, u16 height, u16 y0, u16 fullHeight, u32 seq
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import glob
import hashlib
import json
import os
import struct
import sys
import threading
import time
from ctypes import (
    POINTER, Structure, Union, byref, c_char, c_double, c_int, c_long, c_ubyte, cdll,
)

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PORT = 8765
DEFAULT_ORIGINS = ["https://radoslawo81.github.io", "http://localhost", "http://127.0.0.1"]
MAGIC = 0x46414F50  # 'POAF'

# ---------------------------------------------------------------- SDK (ctypes) ---------------

POA_OK = 0
POA_RAW16 = 1
POA_EXPOSURE, POA_GAIN, POA_TEMPERATURE, POA_OFFSET = 0, 1, 3, 7
POA_FRAME_LIMIT = 26
POA_USB_BANDWIDTH_LIMIT = 28
ERRORS = {
    1: "invalid index", 2: "invalid camera ID", 3: "invalid config", 4: "invalid argument", 5: "camera not opened",
    6: "camera not found", 7: "value out of limit", 8: "exposure failed", 9: "timeout", 10: "buffer too small",
    11: "camera is exposing", 12: "invalid pointer", 13: "config not writable", 14: "config not readable",
    15: "access denied", 16: "operation failed", 17: "memory allocation failed",
}


class POAConfigValue(Union):
    _fields_ = [("intValue", c_long), ("floatValue", c_double), ("boolValue", c_int)]


class POACameraProperties(Structure):
    _fields_ = [
        ("cameraModelName", c_char * 256), ("userCustomID", c_char * 16), ("cameraID", c_int),
        ("maxWidth", c_int), ("maxHeight", c_int), ("bitDepth", c_int), ("isColorCamera", c_int),
        ("isHasST4Port", c_int), ("isHasCooler", c_int), ("isUSB3Speed", c_int), ("bayerPattern", c_int),
        ("pixelSize", c_double), ("SN", c_char * 64), ("sensorModelName", c_char * 32),
        ("localPath", c_char * 256), ("bins", c_int * 8), ("imgFormats", c_int * 8),
        ("isSupportHardBin", c_int), ("pID", c_int), ("reserved", c_char * 248),
    ]


class POAConfigAttributes(Structure):
    _fields_ = [
        ("isSupportAuto", c_int), ("isWritable", c_int), ("isReadable", c_int), ("configID", c_int),
        ("valueType", c_int), ("maxValue", POAConfigValue), ("minValue", POAConfigValue),
        ("defaultValue", POAConfigValue), ("szConfName", c_char * 64), ("szDescription", c_char * 128),
        ("reserved", c_char * 64),
    ]


class SdkError(Exception):
    pass


def find_sdk_lib(explicit: str | None) -> str:
    if explicit:
        return explicit
    hits = sorted(glob.glob(os.path.join(HERE, "sdk", "*", "lib", "libPlayerOneCamera.dylib")))
    hits += sorted(glob.glob(os.path.join(HERE, "sdk", "*", "lib", "x64", "libPlayerOneCamera.so")))
    if not hits:
        raise SystemExit("Player One SDK not found in bridge/sdk/. Run bridge/setup_mac.sh or pass --sdk <path to libPlayerOneCamera.dylib>.")
    return hits[-1]


class Sdk:
    def __init__(self, path: str):
        self.dll = cdll.LoadLibrary(path)
        d = self.dll
        d.POAGetCameraCount.restype = c_int
        d.POAGetCameraProperties.argtypes = [c_int, POINTER(POACameraProperties)]
        d.POAGetConfigAttributesByConfigID.argtypes = [c_int, c_int, POINTER(POAConfigAttributes)]
        d.POASetConfig.argtypes = [c_int, c_int, POAConfigValue, c_int]
        d.POAGetConfig.argtypes = [c_int, c_int, POINTER(POAConfigValue), POINTER(c_int)]
        d.POAGetImageData.argtypes = [c_int, POINTER(c_ubyte), c_long, c_int]
        d.POAGetSDKVersion.restype = POINTER(c_ubyte)

    def check(self, err: int, what: str) -> None:
        if err != POA_OK:
            raise SdkError(f"{what}: {ERRORS.get(err, f'error {err}')}")

    def version(self) -> str:
        p = self.dll.POAGetSDKVersion()
        out = bytearray()
        i = 0
        while p[i] and i < 64:
            out.append(p[i])
            i += 1
        return out.decode(errors="replace")


# ---------------------------------------------------------------- camera worker --------------

class Camera:
    """Owns the SDK camera. The capture loop runs in its own thread; settings arrive from asyncio."""

    def __init__(self, sdk: Sdk, index: int, on_frame, on_info, on_error, max_fps: int = 30):
        self.sdk = sdk
        self.index = index
        self.max_fps = max_fps
        self.on_frame = on_frame
        self.on_info = on_info
        self.on_error = on_error
        self.lock = threading.Lock()
        self.lifecycle = threading.Lock()
        self.pending_roi: tuple[int, int] | None = None
        self.pending_set: dict = {}
        self.running = False
        self.thread: threading.Thread | None = None
        self.cam_id = -1
        self.props: POACameraProperties | None = None
        self.roi = (0, 0)  # (y0, height) actually configured
        self.info: dict = {}

    # ---- called from asyncio ----
    def request_roi(self, y: int, h: int) -> None:
        with self.lock:
            self.pending_roi = (int(y), int(h))

    def request_set(self, values: dict) -> None:
        with self.lock:
            self.pending_set.update(values)

    def start(self) -> None:
        # Start/stop are serialized: the SDK crashes if a new capture thread opens the camera while the
        # previous one is still closing it (quick disconnect + reconnect, e.g. a page reload)
        with self.lifecycle:
            if self.running and self.thread and self.thread.is_alive():
                return
            if self.thread:
                self.thread.join()
            self.running = True
            self.thread = threading.Thread(target=self._run, name="poa-capture", daemon=True)
            self.thread.start()

    def stop(self) -> None:
        with self.lifecycle:
            self.running = False
            if self.thread:
                self.thread.join()
                self.thread = None

    # ---- capture thread ----
    def _open(self) -> None:
        d, sdk = self.sdk.dll, self.sdk
        count = d.POAGetCameraCount()
        if count <= self.index:
            raise SdkError("no Player One camera found (is it plugged in and not used by another program?)")
        props = POACameraProperties()
        sdk.check(d.POAGetCameraProperties(self.index, byref(props)), "get properties")
        self.props = props
        self.cam_id = props.cameraID
        sdk.check(d.POAOpenCamera(self.cam_id), "open camera")
        sdk.check(d.POAInitCamera(self.cam_id), "init camera")
        sdk.check(d.POASetImageFormat(self.cam_id, POA_RAW16), "set RAW16")
        if props.isUSB3Speed:
            self._set_int(POA_USB_BANDWIDTH_LIMIT, 100, False, quiet=True)
        # Short exposures on a small ROI reach ~200 fps; the app gains nothing above ~30 fps and the browser would only spend CPU
        self._set_int(POA_FRAME_LIMIT, self.max_fps, False, quiet=True)
        self._apply_roi(0, 0)

    def _close(self) -> None:
        if self.cam_id >= 0:
            self.sdk.dll.POAStopExposure(self.cam_id)
            self.sdk.dll.POACloseCamera(self.cam_id)
            self.cam_id = -1

    def _attr(self, conf: int) -> POAConfigAttributes | None:
        a = POAConfigAttributes()
        if self.sdk.dll.POAGetConfigAttributesByConfigID(self.cam_id, conf, byref(a)) != POA_OK:
            return None
        return a

    def _get_int(self, conf: int) -> tuple[int, bool]:
        v, auto = POAConfigValue(), c_int(0)
        self.sdk.check(self.sdk.dll.POAGetConfig(self.cam_id, conf, byref(v), byref(auto)), "get config")
        return int(v.intValue), bool(auto.value)

    def _set_int(self, conf: int, value: int, auto: bool, quiet: bool = False) -> None:
        v = POAConfigValue()
        v.intValue = int(value)
        err = self.sdk.dll.POASetConfig(self.cam_id, conf, v, int(auto))
        if not quiet:
            self.sdk.check(err, "set config")

    def _apply_roi(self, y: int, h: int) -> None:
        d, sdk, p = self.sdk.dll, self.sdk, self.props
        assert p is not None
        full_h = p.maxHeight
        if h <= 0 or h >= full_h:
            y, h = 0, full_h
        h = min(full_h, h + (h & 1))  # height must be even
        y = max(0, min(full_h - h, y - (y & 1)))
        d.POAStopExposure(self.cam_id)
        sdk.check(d.POASetImageSize(self.cam_id, p.maxWidth, h), "set ROI size")
        sdk.check(d.POASetImageStartPos(self.cam_id, 0, y), "set ROI position")
        w, hh = c_int(0), c_int(0)
        d.POAGetImageSize(self.cam_id, byref(w), byref(hh))
        self.width, self.height = w.value, hh.value
        self.roi = (y, self.height)
        self.buf = (c_ubyte * (self.width * self.height * 2))()
        sdk.check(d.POAStartExposure(self.cam_id, 0), "start video")  # 0 = video mode (continuous)

    def _apply_set(self, values: dict) -> None:
        exp_us, exp_auto = self._get_int(POA_EXPOSURE)
        if "autoExposure" in values:
            exp_auto = bool(values["autoExposure"])
        if "exposureUs" in values:
            exp_us = int(values["exposureUs"])
            if "autoExposure" not in values:
                exp_auto = False
        if "exposureUs" in values or "autoExposure" in values:
            self._set_int(POA_EXPOSURE, exp_us, exp_auto)
        if "gain" in values:
            self._set_int(POA_GAIN, int(values["gain"]), False)
        if "offset" in values:
            self._set_int(POA_OFFSET, int(values["offset"]), False)

    def _range(self, conf: int) -> dict | None:
        a = self._attr(conf)
        if a is None:
            return None
        value, auto = self._get_int(conf)
        return {
            "min": int(a.minValue.intValue), "max": int(a.maxValue.intValue),
            "default": int(a.defaultValue.intValue), "value": value, "auto": auto,
            "canAuto": bool(a.isSupportAuto),
        }

    def _publish_info(self) -> None:
        p = self.props
        assert p is not None
        tv, ta = POAConfigValue(), c_int(0)
        has_temp = self.sdk.dll.POAGetConfig(self.cam_id, POA_TEMPERATURE, byref(tv), byref(ta)) == POA_OK
        self.info = {
            "type": "info",
            "model": p.cameraModelName.decode(errors="replace"),
            "sensor": p.sensorModelName.decode(errors="replace"),
            "sn": p.SN.decode(errors="replace"),
            "maxWidth": p.maxWidth, "maxHeight": p.maxHeight, "bitDepth": p.bitDepth,
            "pixelSize": p.pixelSize, "usb3": bool(p.isUSB3Speed), "sdk": self.sdk.version(),
            "roi": {"y": self.roi[0], "h": self.roi[1], "width": self.width},
            "exposureUs": self._range(POA_EXPOSURE),
            "gain": self._range(POA_GAIN),
            "offset": self._range(POA_OFFSET),
            "temperature": round(tv.floatValue, 1) if has_temp else None,
        }
        self.on_info(self.info)

    def _run(self) -> None:
        d = self.sdk.dll
        try:
            self._open()
            self._publish_info()
        except Exception as e:  # noqa: BLE001
            self.on_error(str(e))
            self._close()
            self.running = False
            return
        seq = 0
        last_info = time.monotonic()
        ready = c_int(0)
        while self.running:
            try:
                with self.lock:
                    roi, self.pending_roi = self.pending_roi, None
                    values, self.pending_set = self.pending_set, {}
                changed = False
                if roi is not None and roi != self.roi:
                    self._apply_roi(*roi)
                    changed = True
                if values:
                    self._apply_set(values)
                    changed = True
                if changed or time.monotonic() - last_info > 2:
                    self._publish_info()
                    last_info = time.monotonic()
                d.POAImageReady(self.cam_id, byref(ready))
                if not ready.value:
                    time.sleep(0.002)
                    continue
                err = d.POAGetImageData(self.cam_id, self.buf, len(self.buf), 1000)
                if err != POA_OK:
                    continue
                seq += 1
                header = struct.pack("<IHHHHI", MAGIC, self.width, self.height, self.roi[0], self.props.maxHeight, seq)
                self.on_frame(header + bytes(self.buf))
            except SdkError as e:
                self.on_error(str(e))
                time.sleep(0.5)
        self._close()


# ---------------------------------------------------------------- WebSocket server -----------

class Client:
    def __init__(self, writer: asyncio.StreamWriter):
        self.writer = writer
        self.frame: bytes | None = None
        self.texts: list[str] = []
        self.wake = asyncio.Event()
        self.closed = False


def ws_frame(opcode: int, payload: bytes) -> bytes:
    n = len(payload)
    if n < 126:
        head = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 65536:
        head = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    return head + payload


class Bridge:
    def __init__(self, sdk: Sdk, index: int, origins: list[str], any_origin: bool, max_fps: int = 30):
        self.loop = asyncio.get_running_loop()
        self.clients: set[Client] = set()
        self.origins = origins
        self.any_origin = any_origin
        self.camera = Camera(sdk, index, self._frame_cb, self._info_cb, self._error_cb, max_fps)
        self.info_text: str | None = None
        self.frames = 0

    # callbacks from the capture thread
    def _frame_cb(self, data: bytes) -> None:
        self.loop.call_soon_threadsafe(self._broadcast_frame, data)

    def _info_cb(self, info: dict) -> None:
        self.loop.call_soon_threadsafe(self._broadcast_text, json.dumps(info), True)

    def _error_cb(self, msg: str) -> None:
        print(f"[camera] {msg}", file=sys.stderr)
        self.loop.call_soon_threadsafe(self._broadcast_text, json.dumps({"type": "error", "message": msg}), False)

    def _broadcast_frame(self, data: bytes) -> None:
        self.frames += 1
        for c in self.clients:
            c.frame = data  # keep only the newest frame: a slow client skips frames instead of lagging
            c.wake.set()

    def _broadcast_text(self, text: str, is_info: bool) -> None:
        if is_info:
            self.info_text = text
        for c in self.clients:
            c.texts.append(text)
            c.wake.set()

    def origin_ok(self, origin: str | None) -> bool:
        if self.any_origin or not origin:
            return True  # no Origin header: not a browser page (e.g. a local script)
        for o in self.origins:
            if origin == o or origin.startswith(o + ":"):
                return True
        return False

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            request = await reader.readuntil(b"\r\n\r\n")
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            writer.close()
            return
        lines = request.decode(errors="replace").split("\r\n")
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        key = headers.get("sec-websocket-key")
        origin = headers.get("origin")
        if not key or "websocket" not in headers.get("upgrade", "").lower():
            body = b"WebSpectrometer2.0 Player One bridge is running. Connect from the app.\n"
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: %d\r\n\r\n%s" % (len(body), body))
            await writer.drain()
            writer.close()
            return
        if not self.origin_ok(origin):
            print(f"[bridge] refused connection from origin {origin} (use --allow-origin)", file=sys.stderr)
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            writer.close()
            return
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        writer.write(
            ("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
             f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode()
        )
        await writer.drain()
        client = Client(writer)
        self.clients.add(client)
        print(f"[bridge] client connected ({origin or 'no origin'})")
        if self.info_text:
            client.texts.append(self.info_text)
            client.wake.set()
        await asyncio.to_thread(self.camera.start)
        sender = asyncio.create_task(self._sender(client))
        try:
            await self._receiver(reader, client)
        finally:
            client.closed = True
            client.wake.set()
            self.clients.discard(client)
            await sender
            writer.close()
            print("[bridge] client disconnected")
            if not self.clients:
                self.info_text = None
                await asyncio.to_thread(self.camera.stop)
                if self.clients:  # someone connected while the camera was closing
                    await asyncio.to_thread(self.camera.start)

    async def _sender(self, c: Client) -> None:
        try:
            while not c.closed:
                await c.wake.wait()
                c.wake.clear()
                while c.texts:
                    c.writer.write(ws_frame(0x1, c.texts.pop(0).encode()))
                if c.frame is not None:
                    data, c.frame = c.frame, None
                    c.writer.write(ws_frame(0x2, data))
                await c.writer.drain()
        except (ConnectionError, OSError):
            c.closed = True

    async def _receiver(self, reader: asyncio.StreamReader, c: Client) -> None:
        try:
            while True:
                b1, b2 = await reader.readexactly(2)
                opcode = b1 & 0x0F
                n = b2 & 0x7F
                if n == 126:
                    (n,) = struct.unpack("!H", await reader.readexactly(2))
                elif n == 127:
                    (n,) = struct.unpack("!Q", await reader.readexactly(8))
                mask = await reader.readexactly(4) if b2 & 0x80 else b"\0\0\0\0"
                payload = bytearray(await reader.readexactly(n))
                for i in range(n):
                    payload[i] ^= mask[i & 3]
                if opcode == 0x8:  # close
                    c.writer.write(ws_frame(0x8, b""))
                    return
                if opcode == 0x9:  # ping
                    c.writer.write(ws_frame(0xA, bytes(payload)))
                    continue
                if opcode == 0x1:
                    self._command(payload.decode(errors="replace"))
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            return

    def _command(self, text: str) -> None:
        try:
            msg = json.loads(text)
        except json.JSONDecodeError:
            return
        cmd = msg.get("cmd")
        if cmd == "roi":
            self.camera.request_roi(int(msg.get("y", 0)), int(msg.get("h", 0)))
        elif cmd == "set":
            self.camera.request_set({k: msg[k] for k in ("exposureUs", "gain", "offset", "autoExposure") if k in msg})


async def main() -> None:
    ap = argparse.ArgumentParser(description="Player One camera bridge for WebSpectrometer2.0")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--camera", type=int, default=0, help="camera index when several are plugged in")
    ap.add_argument("--sdk", help="path to libPlayerOneCamera.dylib (default: bridge/sdk/*/lib)")
    ap.add_argument("--allow-origin", action="append", default=[], help="extra web page origin allowed to connect")
    ap.add_argument("--any-origin", action="store_true", help="allow any web page to connect (not recommended)")
    ap.add_argument("--max-fps", type=int, default=30, help="frame rate limit (0 = none), default 30")
    ap.add_argument("--list", action="store_true", help="list cameras and exit")
    args = ap.parse_args()

    sdk = Sdk(find_sdk_lib(args.sdk))
    print(f"Player One SDK {sdk.version()}")
    n = sdk.dll.POAGetCameraCount()
    for i in range(n):
        p = POACameraProperties()
        if sdk.dll.POAGetCameraProperties(i, byref(p)) == POA_OK:
            print(f"  [{i}] {p.cameraModelName.decode()} ({p.sensorModelName.decode()}) {p.maxWidth}x{p.maxHeight}, "
                  f"{p.bitDepth}-bit, {'USB3' if p.isUSB3Speed else 'USB2'}, SN {p.SN.decode()}")
    if n == 0:
        print("  no camera found")
    if args.list:
        return

    bridge = Bridge(sdk, args.camera, DEFAULT_ORIGINS + args.allow_origin, args.any_origin, args.max_fps)
    try:
        server = await asyncio.start_server(bridge.handle, "127.0.0.1", args.port, limit=1 << 16)
    except OSError as e:
        if e.errno in (48, 98):  # EADDRINUSE (macOS, Linux)
            raise SystemExit(f"Port {args.port} is already in use: the bridge is probably already running in another "
                             f"Terminal window (just connect from the app), or use --port.") from None
        raise
    print(f"Bridge listening on ws://127.0.0.1:{args.port}  (Ctrl+C to stop)")
    async with server:
        await server.serve_forever()


def ensure_libusb_path() -> None:
    """The SDK links @rpath/libusb-1.0.0.dylib; point dyld at Homebrew's libusb by re-executing once."""
    if sys.platform != "darwin" or os.environ.get("POA_BRIDGE_REEXEC"):
        return
    dirs = [d for d in ("/opt/homebrew/lib", "/usr/local/lib") if os.path.exists(os.path.join(d, "libusb-1.0.0.dylib"))]
    if not dirs:
        raise SystemExit("libusb not found. Install it with: brew install libusb")
    env = dict(os.environ)
    env["DYLD_FALLBACK_LIBRARY_PATH"] = ":".join(dirs + [p for p in env.get("DYLD_FALLBACK_LIBRARY_PATH", "").split(":") if p])
    env["POA_BRIDGE_REEXEC"] = "1"
    os.execve(sys.executable, [sys.executable, os.path.abspath(__file__)] + sys.argv[1:], env)


if __name__ == "__main__":
    ensure_libusb_path()
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
