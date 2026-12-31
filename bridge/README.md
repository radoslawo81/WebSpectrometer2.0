# Player One bridge (Neptune-M and other Player One cameras)

## Ściąga / Cheat sheet

macOS: poniżej / below · Windows: [po polsku](#windows-po-polsku) · [in English](#windows-in-english)

**Przycisk w programie (PL)**: „Bridge macOS” / „Bridge Windows” w panelu obrotnicy uruchamia mostek i łączy kamerę. Instalacja raz na każdym komputerze:

- macOS (Terminal): `cd ~/WebSpectrometer2.0 && git checkout main && git pull && bridge/install_button_mac.sh`
- Windows (PowerShell, po pierwszej instalacji opisanej niżej): `powershell -ExecutionPolicy Bypass -File $HOME\WebSpectrometer2.0-main\bridge\install_button_windows.ps1`

**Button in the app (EN)**: *Bridge macOS* / *Bridge Windows* in the turntable panel starts the bridge and connects the camera. Run the matching command above once on each computer. It registers the address `webspectrometer-bridge://` for your user; the address carries no data, it only starts the bridge.

**PL – codzienne uruchomienie (macOS)**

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

**EN – everyday start (macOS)**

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

### Windows (po polsku)

Polecenia wpisuj w PowerShell. Git nie jest potrzebny.

**Pierwsza instalacja (raz)**

1. Zainstaluj 64-bitowego Pythona 3 z [python.org](https://www.python.org/downloads/windows/). Sprawdź w nowym oknie PowerShell: `python --version`. Jeśli pojawi się `No runtimes are installed`, wpisz `py install default`.
2. Ze [strony Player One](https://player-one-astronomy.com/service/software/) zainstaluj **Camera Driver** i pobierz do folderu Pobrane **Camera SDK** dla Windows (`PlayerOne_Camera_SDK_Windows_V….zip`). Potrzebne są oba: sam sterownik nie wystarczy.
3. Pobierz program (to samo polecenie później go aktualizuje, folder `bridge\sdk` zostaje):

   ```powershell
   cd ~
   Invoke-WebRequest https://github.com/radoslawo81/WebSpectrometer2.0/archive/refs/heads/main.zip -OutFile ws.zip
   Expand-Archive ws.zip -DestinationPath . -Force
   ```

4. Rozpakuj SDK do `bridge\sdk`:

   ```powershell
   cd ~\WebSpectrometer2.0-main
   Get-ChildItem ~\Downloads -Filter PlayerOne_Camera_SDK_Windows*.zip | ForEach-Object { Expand-Archive $_.FullName -DestinationPath bridge\sdk -Force }
   Get-ChildItem bridge\sdk -Recurse -Filter PlayerOneCamera.dll | Select-Object -ExpandProperty FullName
   ```

   Ostatnie polecenie ma wypisać ścieżki do `PlayerOneCamera.dll`, w tym jedną z `x64`.

**Codzienne uruchomienie**

Podłącz kamerę, zamknij SharpCap i FireCapture, potem:

```powershell
cd ~\WebSpectrometer2.0-main
$dll = (Get-ChildItem bridge\sdk -Recurse -Filter PlayerOneCamera.dll | Where-Object FullName -match 'x64' | Select-Object -First 1).FullName
python bridge\poa_bridge.py --sdk "$dll"
```

Zostaw okno otwarte. Gdy pojawi się `Bridge listening on ws://127.0.0.1:8765`, otwórz aplikację w Chrome na tym samym komputerze i połącz się tak samo jak na Macu (punkty 2–4 na początku ściągi).

| Komunikat | Co zrobić |
| --- | --- |
| `No runtimes are installed` | Jednorazowo: `py install default`. |
| `argument --sdk: expected one argument` | `$dll` jest puste: SDK nie jest rozpakowane w `bridge\sdk` (punkt 4) albo w tym oknie nie wykonano linii `$dll = …`. |
| `Player One SDK not found` | Brakuje `--sdk "$dll"`: na Windows mostek nie szuka SDK sam. |
| `Errno 10048` | Port 8765 jest zajęty, zwykle przez mostek działający w innym oknie: po prostu połącz się w aplikacji. |
| `no Player One camera found` / `no camera found` | Podłącz kamerę, zamknij programy, które jej używają, sprawdź, czy sterownik jest zainstalowany. |

### Windows (in English)

Type the commands in PowerShell. Git is not needed.

**First setup (once)**

1. Install 64-bit Python 3 from [python.org](https://www.python.org/downloads/windows/). Check it in a new PowerShell window: `python --version`. If it says `No runtimes are installed`, run `py install default`.
2. From the [Player One website](https://player-one-astronomy.com/service/software/) install the **Camera Driver** and download the **Camera SDK** for Windows (`PlayerOne_Camera_SDK_Windows_V….zip`) to your Downloads folder. Both are needed: the driver alone is not enough.
3. Download the program (the same command updates it later, `bridge\sdk` is kept):

   ```powershell
   cd ~
   Invoke-WebRequest https://github.com/radoslawo81/WebSpectrometer2.0/archive/refs/heads/main.zip -OutFile ws.zip
   Expand-Archive ws.zip -DestinationPath . -Force
   ```

4. Unpack the SDK into `bridge\sdk`:

   ```powershell
   cd ~\WebSpectrometer2.0-main
   Get-ChildItem ~\Downloads -Filter PlayerOne_Camera_SDK_Windows*.zip | ForEach-Object { Expand-Archive $_.FullName -DestinationPath bridge\sdk -Force }
   Get-ChildItem bridge\sdk -Recurse -Filter PlayerOneCamera.dll | Select-Object -ExpandProperty FullName
   ```

   The last command should print the paths of `PlayerOneCamera.dll`, one of them with `x64`.

**Everyday start**

Plug the camera in, close SharpCap and FireCapture, then:

```powershell
cd ~\WebSpectrometer2.0-main
$dll = (Get-ChildItem bridge\sdk -Recurse -Filter PlayerOneCamera.dll | Where-Object FullName -match 'x64' | Select-Object -First 1).FullName
python bridge\poa_bridge.py --sdk "$dll"
```

Keep the window open. When it prints `Bridge listening on ws://127.0.0.1:8765`, open the app in Chrome on the same computer and connect as on a Mac (steps 2–4 of the English macOS cheat sheet above).

| Message | What to do |
| --- | --- |
| `No runtimes are installed` | Once: `py install default`. |
| `argument --sdk: expected one argument` | `$dll` is empty: the SDK is not unpacked in `bridge\sdk` (step 4), or the `$dll = …` line was not run in this window. |
| `Player One SDK not found` | `--sdk "$dll"` is missing: on Windows the bridge does not look for the SDK itself. |
| `Errno 10048` | Port 8765 is taken, usually by a bridge running in another window: just connect from the app. |
| `no Player One camera found` / `no camera found` | Plug the camera in, close programs using it, check that the driver is installed. |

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

## Setup on Windows (once)

See [Windows (in English)](#windows-in-english) above: Python, the camera driver and the Camera SDK for
Windows. The path of the x64 `PlayerOneCamera.dll` has to be passed with `--sdk`.

## Use

1. Plug in the camera and close other programs that use it (FireCapture, SharpCap, …).
2. Start the bridge and leave the Terminal window open (macOS; on Windows use the command from
   [Everyday start](#windows-in-english)):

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
