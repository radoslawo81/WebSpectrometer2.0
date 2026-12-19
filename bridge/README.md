# Player One bridge (Neptune-M and other Player One cameras)

## Ściąga / Cheat sheet

**PL – codzienne uruchomienie**

```bash
cd ~/WebSpectrometer2.0
git checkout main
git pull
python3 bridge/poa_bridge.py
```

1. Zostaw okno Terminala otwarte. Ma się pojawić `Neptune-M (IMX178) …` i `Bridge listening on ws://127.0.0.1:8765`.
2. Otwórz https://radoslawo81.github.io/WebSpectrometer2.0/ (Chrome), *Urządzenie wideo* → **Player One (mostek)** → **Połącz**.
3. Jeśli Chrome pyta o dostęp do urządzeń w sieci lokalnej: **Zezwól**.
4. Ekspozycja, wzmocnienie i offset są pod listą urządzeń oraz w *Ustawieniach wejścia wideo*. Zatrzymanie mostka: **Ctrl+C**.

| Komunikat | Co zrobić |
| --- | --- |
| `can't open file '…/bridge/poa_bridge.py'` | Nie jesteś w folderze projektu: najpierw `cd ~/WebSpectrometer2.0`. |
| `Port 8765 is already in use` | Mostek już działa w innym oknie Terminala: po prostu połącz się w aplikacji. |
| `no Player One camera found` | Podłącz kamerę, zamknij FireCapture / SharpCap / inne programy, które jej używają. |
| `Player One SDK not found` / `libusb not found` | Jednorazowo: `bridge/setup_mac.sh`. |
| `refusing to fetch into branch 'refs/heads/neptune'` | Stare polecenia z gałęzią `neptune` nie są już potrzebne: mostek jest w `main`. Użyj poleceń powyżej. |

Pierwsza instalacja na nowym Macu (raz): `cd ~/WebSpectrometer2.0 && bridge/setup_mac.sh` (instaluje libusb z Homebrew i pobiera SDK Player One do `bridge/sdk/`).

**EN – everyday start**

```bash
cd ~/WebSpectrometer2.0
git checkout main
git pull
python3 bridge/poa_bridge.py
```

1. Keep the Terminal window open; it prints `Neptune-M (IMX178) …` and `Bridge listening on ws://127.0.0.1:8765`.
2. Open https://radoslawo81.github.io/WebSpectrometer2.0/ in Chrome, *Video input device* → **Player One (bridge)** → **Connect**.
3. If Chrome asks for access to devices on your local network: **Allow**.
4. Exposure, gain and offset are under the device list and in *Video input settings*. Stop the bridge with **Ctrl+C**.

`Port 8765 is already in use` means the bridge is already running in another window. `no Player One camera found`: plug the camera in and close other programs using it. First setup on a new Mac: `bridge/setup_mac.sh`.

---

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
