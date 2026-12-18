# Player One bridge (Neptune-M and other Player One cameras)

Player One astronomy cameras are not webcams (not UVC), so Chrome cannot open them directly, and
their USB protocol is only known to the vendor SDK. This small program runs on your computer,
opens the camera through the official Player One Camera SDK and sends raw 16-bit frames to
WebSpectrometer2.0 over a WebSocket on `ws://127.0.0.1:8765`.

What you get in the app:

- raw RAW16 data (12/14-bit ADC, no gamma, no compression), averaged per column at full precision
- only the sensor rows of the ROI strip are read out, so the frame rate stays high
- exposure (µs to minutes), gain and offset, from the app; the *Video controls* and
  *Frame stacking* windows work as with a webcam

## Setup on macOS (once)

```bash
bridge/setup_mac.sh
```

It installs `libusb` with Homebrew and downloads the Player One Camera SDK for macOS into
`bridge/sdk/` (not committed). Only Python 3 from python.org or Homebrew is needed, no extra
Python packages.

## Use

1. Plug in the camera and close other programs that use it (FireCapture, SharpCap, …).
2. Start the bridge and leave the Terminal window open:

   ```bash
   python3 bridge/poa_bridge.py
   ```

   `python3 bridge/poa_bridge.py --list` only lists the cameras. Frames are limited to 30 fps by
   default (`--max-fps 0` removes the limit; a short exposure on the ROI strip reaches ~200 fps).
3. In the app pick **Player One (bridge)** in *Video input device* and press **Connect**.
   Chrome may ask to allow access to devices on the local network: allow it.

Exposure, gain and offset are under the device list. The bridge accepts connections only from
the online app (`https://radoslawo81.github.io`) and `localhost`; add another page with
`--allow-origin https://example.org`.

## Protocol

Text messages are JSON. The app sends `{"cmd":"roi","y":<row>,"h":<rows>}` and
`{"cmd":"set","exposureUs":…, "gain":…, "offset":…, "autoExposure":…}`. The bridge answers with
`{"type":"info",…}` (camera, ranges, current values, temperature) and `{"type":"error",…}`.
Frames are binary: a 16-byte header (`'POAF'`, width, height, first row, full height, frame
number; little endian) followed by width × height `uint16` pixels.
