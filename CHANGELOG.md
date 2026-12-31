# Changelog

All notable changes of WebSpectrometer2.0. Versions before 2.0.0 were published as the fork `radoslawo81/WebSpectrometer`.

## 2.18.1 – 2026-12-31

- **More room for the graph**: with a Player One camera connected the graph starts about 110 pixels higher. The *Video input controls* button moved into the *Video input device* panel, beside gain and offset, and that panel is now as high as *Filters*
- The file name panel is one row, as high as the turntable panel; the note about dropping files is its tooltip

## 2.18.0 – 2026-12-31

- **Turntable panel on the main screen**, under *Light quality* and *Sensor samples*: connection, position in nm and degrees, turning by ±0.02 / 0.1 / 1°, *Go to* a wavelength or an angle, **STOP**, *Restore calibration* and *Park*. Until now these were spread over the mosaic window, the toolbar and the turntable's own web page
- The panel appears once a turntable has been set up; *Tools → Turntable panel* hides it, and the two buttons then return to the toolbar. The settings of the automatic scan stay in the mosaic window (button *Scan…*)
- **Bridge Windows** and **Bridge macOS** buttons next to *Park* start the Player One (Neptune) bridge on the computer and connect the camera. Needs a one-time setup (`bridge/install_button_mac.sh` or `bridge/install_button_windows.ps1`); the program shows the command
- Parking can be stopped

## 2.17.1 – 2026-12-31

- Filter curve: **live averaging** over the last 20 frames (selectable in the *Transmission* window). The curve settles by itself, starts afresh as soon as a filter is put in or taken out, and saves no files. *Average* in the Filters panel works as before
- The dark and 100 % spectra are averaged over the same number of frames (was 5 with a slow camera), because their noise stays in every curve
- Wavelengths are greyed out where the noise of the result would exceed about 10 %, measured from the lamp frames, instead of only below 2 % of the lamp maximum

## 2.17.0 – 2026-12-31

- **Filter curve on the main graph** (*Transmission* window or **Filter %** under the graph): store the spectrum of a lamp without a filter as 100 %, and the whole spectrum becomes a flat line at 100 %. With a filter in the beam the graph shows only the filter, live, in % of the lamp at every wavelength, with the value at the cursor in the status bar. Wavelengths where the lamp is too weak are greyed out
- The 100 % and dark spectra are averaged over 2 seconds (at least 5 frames) and kept after the page is closed, with the time they were taken
- Works with files too: open the lamp spectrum, store it as 100 %, then open the spectrum with the filter (e.g. two Sol'Ex scans)
- New warnings: no dark spectrum, wavelength axis changed since 100 % was stored, Background filter switched in between
- The value at the cursor follows the mouse also for a spectrum opened from a file
- A dark spectrum taken at another grating position is now used through its mean level; before it was ignored without notice

## 2.16.1 – 2026-12-28

- Automatic scan: *Stop for* is now called **Collect for** (Polish: *Czas zbierania*), because it is the time in which camera frames are collected and averaged, not a pause or the exposure. Next to it the program shows about how many frames will be averaged at each position, from the exposure and the measured frame rate

## 2.16.0 – 2026-12-28

- **Park** button in the toolbar (shown once a turntable has been set up), for use before the turntable is switched off: the grating turns by up to 1.8° to a place from which the motor should not jump when the power comes back. The program says when the position is stored and the power can go off
- Parking needs the ObrotnicaSolEx firmware with the command `PK`, and one power cycle after that firmware was loaded

## 2.15.1 – 2026-12-28

- *Restore calibration* notices when the motor does not turn the grating (12 V supply off, loose coupling) and says so, instead of reporting that no mercury lines were found
- *Restore calibration* finds the mercury lines with the scale off by up to about 38 nm (was 23 nm)
- *Restore calibration* no longer reports a result and a failure together when the connection drops while the grating returns

## 2.15.0 – 2026-12-28

- **Restore calibration** button in the toolbar (shown once a turntable has been set up): connects the turntable, puts back the calibration saved in it and lets the nm axis follow the grating. With a fluorescent lamp the scale is also checked on the mercury lines 546 and 577/579 nm; an error of 0.5 nm or more is corrected and saved in the turntable. The grating returns to where it was
- The saved calibration needs the ObrotnicaSolEx firmware with the commands `KS` (save) and `KR` (restore); with older firmware the button does everything else

## 2.14.1 – 2026-12-27

- *File → Load calibration* now says what happened: calibration loaded (with the file name and the wavelength range), or wrong file, with the calibration left unchanged. It also says when the scale on the screen will not follow it (spectrum opened from a file, turntable connected)
- A calibration file dropped on the window or opened with *Load data file* is no longer ignored silently: a message points to *File → Load calibration*. Files without a spectrum are reported too
- A calibration file whose points are not in rising order (e.g. written with decimal commas) is refused instead of giving a nonsense scale

## 2.14.0 – 2026-12-27

- **Line tilt** (*Tools → Line tilt*): live angle of the spectral lines from the vertical, for aligning the slit, grating and camera. Large reading with the direction, shift in pixels over the strip height and how much it widens the lines, the strongest line enlarged, the last minute as a graph, and the angle of every line used. Works on bright lines (lamps) and on dark ones (the Sun); with a Player One camera the full 16-bit data are used

## 2.13.0 – 2026-12-23

- While the turntable is connected, the wavelength axis of the live spectrum follows it: grating equation, focal length and offset are those of the automatic scan. During a move single frames are shown, without averaging. Can be switched off in *Spectrum mosaic → Automatic scan*, which puts back the previous calibration
- Spectrum mosaic: the live spectrum is drawn among the captured frames and the view moves with it. Frames captured by hand take their position from the turntable

## 2.12.2 – 2026-12-23

- Automatic scan: when the scan shows the mercury lines of a fluorescent lamp, the wavelength scale is fitted to them at once, without pressing the button. The mean offset of the turntable's scale is kept and applied to the next scans of any source, until the turntable is calibrated again
- Automatic scan: the dispersion is no longer fitted frame by frame, where it drifted by up to 3 %
- Automatic scan: after the fit, a frame without lamp lines can no longer be pulled more than 1.5 nm away by a false match
- Automatic scan: scrolling the window with the pointer over a number box no longer changes the range, step, stop time or focal length

## 2.12.1 – 2026-12-23

- Automatic scan: *Fit to fluorescent lamp lines* corrects a finished scan on the lamp's mercury and argon lines (offset of every frame and the common dispersion) and keeps the focal length found for the next scans. A wrong focal length made the frames drift apart, by up to 20 nm over 400–700 nm

## 2.12.0 – 2026-12-23

- **Automatic scan** (*Tools → Spectrum mosaic*, section at the top): with a motorized grating (ObrotnicaSolEx turntable, over Wi-Fi or USB) the program scans a chosen wavelength range by itself. Range, step (nm) and stop time are set by the user; the grating moves upwards only, every frame is averaged from camera frames exposed after the motor stopped, and the frames are stitched into one spectrum. Each frame gets its wavelength axis from the turntable position and the grating equation (dispersion changes by about a quarter between 400 and 700 nm). Frames whose overlap has no lines are placed by the turntable position instead of being skipped. Overexposed frames are listed, and the scan stops if the grating is moved by hand
- Number boxes accept a decimal comma

## 2.10.2 – 2026-12-19

- A calibration spanning less than 10 nm over the sensor (Sol'Ex with a 2400 l/mm grating, a few nm per frame) is no longer stretched to 10 nm: the axis used to run past the end of the sensor and the rest of the spectrum (and of a saved CSV) was filled with the last sample's value
- Grating model: a calibration with wavelengths outside any real range is not applied, and a fitted focal length far from the lens value is flagged as a probably wrong point

## 2.10.1 – 2026-12-19

- Grating model: the reference line proposed for each found line follows the current calibration / model (it was computed once at *Find lines*, so a calibration changed afterwards left wrong proposals, e.g. Hg 576.96 at the 579.07 line). Each reference line is proposed only for the closest found line

## 2.10.0 – 2026-12-19

- **Grating model** (*Tools → Grating model (calibration from the dial angle)*): wavelength calibration of a rotating-grating spectrograph (Sol'Ex) from the scale ring angle. Lines of known sources are recorded at a few dial angles (found automatically in the spectrum, with the nearest reference line proposed, or entered by hand; second-order lines and the zero order can be used too). The grating equation is fitted with Levenberg–Marquardt: dial zero and camera focal length, optionally the angle between the arms and the sensor tilt, with 1σ errors and per-point residuals. The model sets the calibration for any dial reading (optionally on every new reading), shows the frame's range and nm per degree, and tells where to turn the dial for a wavelength. Grating density is a parameter (3600–150 l/mm). Model and points survive a reload and can be saved / loaded as JSON
- Spectrum mosaic: with a fitted grating model, a *dial* field fills the approximate centre of the next frame from the scale ring reading
- Reference lines: new set *Lasers* – green DPSS 532.0 nm (calibration quality) and laser diodes 405 / 450 / 520 / 635 / 650 nm (approximate)

## 2.9.3 – 2026-12-19

- Spectrum mosaic: no more doubled lines. A frame without a reliable match is no longer put at the planned step (where its lines appeared a second time, shifted) but left out of the mosaic and marked "skipped"; reliably placed frames are averaged where they overlap. *Use uncertain frames* blends the orange ones too
- Spectrum mosaic: with *Average* on, a frame is taken at the end of an averaging block that started after the grating stopped (auto capture waits for two blocks), so a frame no longer mixes two grating positions
- Spectrum mosaic: the search for the next frame follows the real turn of the grating measured on the frames placed so far, not only the planned overlap

## 2.9.2 – 2026-12-19

- Spectrum mosaic: after every capture the frame list scrolls to the new frame, which is highlighted
- Spectrum mosaic: the preview is above the frame list and shows the last 3 frames by default (or the whole mosaic), with the y axis fitted to the shown part of the mosaic; optional square-root scale keeps the weak continuum visible next to strong lines

## 2.9.1 – 2026-12-19

- Spectrum mosaic: the frame list scrolls (with a fixed header) and the window stays within the screen with many frames
- Spectrum mosaic: dispersion may change by at most ±1 % per frame and is fitted only on a good match (correlation ≥ 0.8); intensity is matched only on reliably placed frames and within ×0.5–2 of the previous frame, so one bad seam no longer halves every frame after it

## 2.9.0 – 2026-12-19

- **Spectrum mosaic** (*Tools → Spectrum mosaic (stitch frames)*): wide range at high resolution from frames taken at successive grating angles (e.g. Sol'Ex with a 1200 or 2400 l/mm grating). Every frame is placed automatically on the part it shares with the previous ones: shift and dispersion are fitted by correlating lines and dips, intensities are matched and the seams blended. Planned overlap 10–90 % (presets: 30 % for many lines, 70 % for lamps with few lines), the search is kept near the planned step so few lines cannot match the wrong pair. Optional approximate centre (from the grating scale ring) and "fixed" frames calibrated at their own position. Live overlap readout while turning the grating and optional auto capture when the planned overlap is reached and the spectrum stops moving. Frames can also be added from saved CSV / TXT files; they survive a page reload. The mosaic can be saved as CSV or loaded as a spectrum

## 2.8.1 – 2026-12-19

- Exposure sliders (*Video input settings*, *Frame stacking*) on a log scale and shown in µs / ms / s instead of raw 100 µs units: the whole range from 0.1 ms to 10 s is usable. *Default* sets the camera's own default exposure and gain (Player One) instead of the middle of the range
- Player One: a value just set is no longer thrown back for a moment by a status message from the bridge
- Bridge: clear message when the port is already in use (bridge already running)

## 2.8.0 – 2026-12-18

- **Player One cameras** (e.g. Neptune-M, IMX178 mono) through a small local bridge (`bridge/poa_bridge.py`, Python, official Player One SDK): pick *Player One (bridge)* in *Video input device*. Raw RAW16 frames (12–16-bit, no gamma), only the ROI rows read out from the sensor, exposure / gain / offset set from the app; the Video controls and Frame stacking windows drive the camera as with a webcam

## 2.7.0 – 2026-12-18

- **Frame stacking** (*Tools → Frame stacking (long exposure)*): for weak signals beyond the camera's maximum exposure (e.g. 0.5 s). N raw frames are summed (or averaged): the signal grows ×N and random noise only ×√N. Optional dark frame (mean of N frames with the light blocked) subtracted from every frame, which removes the offset and hot pixels. Clipping is checked in every frame, live and in the result (number of clipped frames and the wavelength), and the window shows the exposure from the camera, the total exposure and the expected noise gain. The result can be saved as CSV or loaded as a spectrum

## 2.6.0 – 2026-11-15

- **Sunglasses tester** (*Tools → Sensors → Sunglasses tester* tab): reference without the lens and measurement with the lens for each light source – LED illuminator 255 / 365 / 380 / 390 / 400 / 410 / 420 nm (one point of the transmission curve each) and a white lamp or sunlight (luminous transmittance τv, filter category 0–4, blue light 410–460 nm, IR, broadband UVA / UVB). UV verdict: UV400 / good / weak / harmful (more UV than visible light), transmission curve on a log scale, comparison table of several pairs, CSV
- Firmware: sunglasses screen “OKULARY” (BOOT cycles to it): IO14 short = reference, then measure; IO14 long = next light source; BOOT long = clear the references. Long / short presses on both buttons. Version 2.6.0

## 2.5.3 – 2026-11-14

- Firmware: buttons on interrupts – presses are no longer lost while a measurement blocks the loop (up to ~0.5 s with both sensors)
- Firmware version shown in the screen header (“USB v2.5.3”) and sent as a `#WSFW` line

## 2.5.2 – 2026-11-14

- Firmware: combined screen with both sensors (UVA / UVB / UVC values on top, 18 triad bars below), shown first when both are connected; BOOT cycles combined → UV → triad

## 2.5.1 – 2026-11-14

- Firmware: the AS7331 is re-initialised automatically when it returns all zeros with −66.9 °C (it lost its settings after a supply dip and stayed in configuration mode); if that does not help, it is searched for again every 3 s

## 2.5.0 – 2026-11-14

- **AS7265x channel correction** (*Sensors → Calibrate triad with a bulb*): one measurement of a clear incandescent bulb of known colour temperature gives a factor Planck(λ, T) / reading for each of the 18 channels; stored in the browser and applied to all new readings (chart, overlay, main graph, CSV, report). Corrects the factory calibration, which was off by up to 2–3× per channel on the tested board
- Firmware: invalid calibrated triad values (damaged 4-byte float reads: NaN, negative, absurd) are read again and otherwise rebuilt from the raw counts with the channel's last good ratio, instead of being shown as 0; the number of repaired reads is reported to the app

## 2.4.0 – 2026-11-14

- **Live sensor overlay on the main graph**: the current AS7331 UV bands and AS7265x channels drawn as translucent bars over their pass bands, together with the live camera spectrum; scale fitted to the camera curve (least squares) or to the graph maximum
- Sensors window wider, bar chart with one equal-width bar per channel, datasheet peak wavelength and channel letter (A…L) under every bar, value above every bar, value grid

## 2.3.0 – 2026-11-14

- **One Sensors window** (*Tools → Sensors (AS7331 UV + AS7265x)…*) replaces the separate UV and triad windows: combined bar chart 240–960 nm (UVA / UVB / UVC bands next to the 18 triad channels), optional per-nm scale so the wide UV bands and the 20 nm triad channels compare, UV values with min / mean / max and trend, controls of both sensors, both CSV logs
- **Show in the main graph** can include the three UV bands (AS7331) together with the triad channels
- Firmware: the display refreshes on its own clock (it no longer depends on the measurement loop or on a host reading the USB port), USB writes cannot block the loop, debounced buttons (no false HOLD at start-up), the triad line is sent in one piece

## 2.2.0 – 2026-11-14

- **18-channel spectrometer (AS7265x)** window (*Tools → 18-channel spectrometer (AS7265x)…*) for the SparkFun Spectral Triad: bar chart on a wavelength axis (linear / log), table of values, gain / integration time / illumination LED control, CSV log
- **Show in the main graph**: the averaged 18-channel spectrum, interpolated to 1 nm, can be loaded into the main graph for light-quality analysis
- **Spectral response calibration with the AS7265x**: the averaged triad reading is used as the reference spectrum for the camera spectrometer (smooth-spectrum sources)
- One serial connection serves both sensor windows; the AS7265x reading is written to saved spectra (`AS7265x` header line) and to the report
- **Firmware renamed to `firmware/tdisplay-s3-sensors`** and extended: AS7331 and/or AS7265x on either I2C connector (two buses, `Wire` on the Qwiic connector, `Wire1` on the side header), automatic gain for both, two screens switched with the BOOT button, AS7265x status LED switched off
- Firmware fix (since 2.1.0): AS7331 gain / conversion time written in configuration mode, init diagnostics on screen and over USB

## 2.1.0 – 2026-11-14

- **UV sensor (AS7331)** window (*Tools → UV sensor (AS7331)…*): Web Serial connection, live UVA / UVB / UVC in µW/cm² with automatic units, min / mean / max since reset, trend per channel, gain / conversion time / period control, CSV log, comparison with the spectrometer's UV-A share; the connection keeps logging when the window is closed
- The last UV sensor reading is written to saved spectrum files (`UVSensor` header line) and to the HTML report
- **Firmware** for the LILYGO T-Display-S3 + AS7331 (`firmware/as7331-tdisplay-s3`): automatic I2C pin and address detection, automatic gain, on-screen readout, simple text protocol

## 2.0.0 – 2026-11-10

Standalone project **WebSpectrometer2.0**, detached from the fork network of jayden-sudo/WebSpectrometer.
- New name, site address and repository: `radoslawo81/WebSpectrometer2.0`
- New README (English and Polish), changelog, history and credits; screenshots from own measurements
- Page metadata, web-app manifest, sitemap and AI-agent description (`llms.txt`) updated for the new project
- About dialog and Help menu point to the new repository
- English and Polish only: the Chinese (simplified and traditional), Italian, French and Portuguese interface and README translations of the base project were removed; a language saved by an older version falls back to the browser language

## 1.2.0 – 2026-11-09

- **Higher-order ghosts**: peaks at 2λ / 3λ of a shorter-wavelength peak are flagged as 2nd / 3rd-order ghosts on the graph and in the Lines table instead of being identified as lines; each order can be switched off in the Lines window
- Broad emission peaks (> 8 nm, LEDs) are no longer identified as atomic lines (phosphor bands still allowed)
- **Band bar** under the graph: UVC, UVB, UVA, blue, green, yellow, orange, red, IR (“Bands” toggle)
- **UV-A share** (340–400 nm of 340–780 nm) in the Light quality panel and window
- CCT and CRI reported only for |Duv| ≤ 0.05; coloured, UV and grow lights show “—” with an explanation

## 1.1.0 – 2026-11-09

- **Spectral response calibration with a choice of source**: incandescent (2700 K), halogen 230 V (2900 K), halogen 12 V (3000 K), CIE illuminant A (2856 K), custom temperature, or a reference spectrum loaded from a file (e.g. a solar spectrum, with optional skipping of the O₂/H₂O bands)
- Calibration refused on a saturated spectrum
- Calibration source stored in the calibration file and in saved spectra

## 1.0.0 – 2026-11-07

First release of the fork:
- FWHM, spectrum comparison (total and UV / B / G / R / IR bands)
- Light quality: CCT, Duv, x/y, CRI Ra and R1–R14, luminous efficacy of radiation, illuminance; halogen response calibration and “Corrected” toggle
- Transmission of glasses, filters and windows; absorbance with Beer–Lambert
- Automatic wavelength calibration from reference lamps (CFL, UVC Hg/Ar, Ne, Na, H, He, sunlight)
- Spectral line identification, 2nd-order helper
- Saturation warning, time log, HDR, HTML/PDF report
- Polish interface, modern scientific theme, camera list fix

## Base

Based on [jayden-sudo/WebSpectrometer](https://github.com/jayden-sudo/WebSpectrometer) v1.0.0, a browser port of [Theremino Spectrometer](https://www.theremino.com/en/downloads/automation#spectrometer) V5.0.
