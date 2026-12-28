# LABSoft-v2

LABSoft v2 is a Raspberry Pi Zero 2W instrument made of an **oscilloscope** and a **function generator**, controlled from a browser. For the oscilloscope, the Pi samples two **ADS7883** ADCs over SPI with DMA and streams the data over WebSocket to a browser UI. The function generator is an **AD9833** DDS driven from the Pi; its UI is in `WebClient/FunctionGenerator/` and its server in `WebServer/FunctionGenerator/`.

The ADC path alone is also published as [LABSoft-v2-ADC-Module-Only](https://github.com/KatsuTeishoku/LABSoft-v2-ADC-Module-Only).

```mermaid
flowchart LR
  A[ADS7883 ADC] -->|SPI + DMA| B[Raspberry Pi Zero 2W<br/>WebServer: rpi_adc_stream_web]
  B -->|WebSocket :8080/ws| C[WebClient<br/>Go/WASM + JS + WebGL]
  C --> D[Oscilloscope]
  C --> E[Function Generator]
  E -->|WebSocket :8080/ws subprotocol fg| F[Pi: rpi_adc_stream_web<br/>AD9833 over GPIO]
```

## Repository layout

```text
LABSoft-v2/
  README.md
  LICENSE
  start-labsoft.sh       Starts the oscilloscope and function generator servers together
  WebClient/
    Oscilloscope/        Oscilloscope browser front end (UI, Go/WASM client, design notes)
    FunctionGenerator/   Function generator browser UI
    Shared/              Home page, theme, scaling and the WASM loader, used by both instruments
  WebServer/
    Oscilloscope/        Raspberry Pi Zero 2W backend (ADC capture, WebSocket, front-end control)
    FunctionGenerator/   C WebSocket server and AD9833 driver, see its readme.md
```

## Quick start

1. **On the Pi:** clone this repository, build, and start the server with WebSocket streaming enabled (see [Development workflow](#development-workflow) and [WebServer](#webserver)).
2. **On your PC:** serve the repository root and open the page (see [WebClient](#webclient)).
3. The client connects to the Raspberry Pi Zero 2W WebServer on port 8080. It tries `lab2pi4.local` first, then the last Pi that answered. `?pi=<host-or-ip>` still overrides that.

## WebClient

| File | Purpose |
|---|---|
| `WebClient/Shared/LABSoft.html` | Main entry page |
| `WebClient/Shared/ui-theme.css` / `ui-theme.js`, `WebClient/Shared/labsoft-viewport-scale.js` | Light/dark theme and page scaling used by both instruments |
| `WebClient/Shared/wasm_exec.js`, `WebClient/Shared/wasm-loader.js` | Go WASM runtime and loader |
| `WebClient/Oscilloscope/Oscilloscope.html` / `Oscilloscope.js` / `Oscilloscope.css` | Oscilloscope UI (WebGL plot, software triggering, measurement cursors; WASM auto-reconnect via `labsoft-pi.js`, `LABSOFT_kickWsReconnect`, and JS `online`/tab-focus hooks) |
| `WebClient/Oscilloscope/Oscilloscope_Workspace.js` | **Workspace** menu: export the capture (CSV, PNG), save and open the setup, default setup |
| `WebClient/Oscilloscope/Oscilloscope_Settings.js` | **Settings** window: calibration per channel and scaling, see the [hardware notes](WebServer/Oscilloscope/docs/Oscilloscope_Hardware.md) |
| `WebClient/Oscilloscope/stream_webClient_wasm.go` -> `stream_webClient.wasm` | WebSocket client compiled to WebAssembly (1s→15s backoff, `LABSOFT_scopeConnect` / `LABSOFT_setWsReconnectEnabled`) |
| `WebClient/Oscilloscope/adc_stream_metrics_client.html` | ADC stream metrics client (standalone page) |
| `WebClient/Oscilloscope/stream_webClient.go` | Native Go console client (not built for the browser). Reads the server URL from the `LABSOFT_WS_URL` environment variable |
| `WebClient/Oscilloscope/DOCS/` | Design notes, e.g. [software triggering and data path](WebClient/Oscilloscope/DOCS/Software_Triggering_and_WebClient.md) |
| `WebClient/Shared/labsoft-help.js` | Opens and closes the **Help** window; its text is in `Oscilloscope.html` and `Function Generator.html` |
| `WebClient/Shared/LABSoft.html` / `LABSoft.css` / `labsoft-home.js` | Home page: the modules, and whether the Pi answers (a short check when the page opens, when its tab is shown again and on **Check again**; every 5 s while no Pi answers) |
| `WebClient/Shared/labsoft-icon.svg` | Browser tab icon of the WebClient pages: a carry box with an analog wave that turns into a digital one |
| `WebClient/Shared/labsoft-workspace-menu.js` | The Workspace menu itself (keyboard, file opening, messages, Undo), shared by both pages |
| `WebClient/FunctionGenerator/Function Generator.html` / `FunctionGenerator.js` / `Function Generator.css` | Function generator UI (Signal Type + Timing panels, actual frequency, Workspace menu, no waveform preview; WebSocket auto-reconnect via `LABSOFT_fgConnect` and `labsoft-pi.js`) |
| `.cursor/rules/senior-engineer.mdc` | Project rule: 4-line plan, repo-accurate diffs, terminal verification before done |
### Run

Serve the repository root with any static web server (the pages link to each other and to `WebClient/Shared/` with relative paths), then open a page in your browser:

```bash
cd LABSoft-v2
python -m http.server 8000
```

- Main page: <http://localhost:8000/WebClient/Shared/LABSoft.html>
- Oscilloscope: <http://localhost:8000/WebClient/Oscilloscope/Oscilloscope.html> (add `?pi=<host-or-ip>` to pick the Pi, for example `?pi=192.168.43.98`)
- Function generator: <http://localhost:8000/WebClient/FunctionGenerator/Function%20Generator.html>

By default `WebClient/Shared/labsoft-pi.js` tries `lab2pi4.local` first, then the last host that answered, then `lab2pi0host.local`. To force an address, open the page with `?pi=<pi-address>`, for example `Oscilloscope.html?pi=169.254.139.244`. (The page sets `window.LABSOFT_WS_URL` itself once it has found the Pi, so setting it by hand does not work.)

(`LABSOFT_FG_WS_URL` does the same for the function generator page. It uses port 8080 as well and asks for the WebSocket subprotocol `fg`. It also accepts `?pi=<host-or-ip>`. The page sets `LABSOFT_DEFER_FG_CONNECT` so the socket opens only after `labsoft-pi.js` resolves the Pi, then calls `LABSOFT_fgConnect()`. On disconnect or tab focus, the client retries with backoff. The server is described in [`WebServer/FunctionGenerator/readme.md`](WebServer/FunctionGenerator/readme.md).)

The oscilloscope page loads the WASM client after `labsoft-pi.js` sets `LABSOFT_WS_URL` (subprotocol `adc-stream`). The WASM module reconnects with 1s→15s backoff; [`Oscilloscope.js`](WebClient/Oscilloscope/Oscilloscope.js) calls `LABSOFT_kickWsReconnect` when the browser goes online or the tab becomes visible, and disables reconnect on unload via `LABSOFT_setWsReconnectEnabled(false)`. On every connect and reconnect the page adopts the server’s sample rate and sample count (so `-R` and `-N` hold until you change them on the page), and sends its front-end settings (Scaling, AC/DC) to the server.

### Workspace menu (oscilloscope)

- **Export data (CSV)**: every sample of the capture on the plot, for the channels that are on: `Time (s)`, `Channel 1 (V)`,
  `Channel 2 (V)`. Time 0 is the trigger marker. Samples that arrived empty are left blank; samples lost without leaving an
  empty one cannot be seen in the file. The lines starting with `#` (date, sample rate, scaling, calibration) can be turned off in the menu.
- **Export image (PNG)**: the plot at 1600 x 1000 with axis titles and the settings used.
- To get the CSV and the image of the same capture, press **Stop** or **Single** first.
- **Save workspace** / **Open workspace**: the channel, horizontal, trigger and mode controls as a `.labworkspace` file (JSON).
  Calibration is not included; it has its own file in **Settings**. Opening a workspace always turns AC coupling off.
- **Default setup**: the controls as they are written in `Oscilloscope.html`. **Undo** in the message brings the previous setup back.

### Workspace menu (function generator)

- **Save workspace** / **Open workspace** / **Default setup** (sine, 100 Hz): the signal type and frequency, as a `.labworkspace` file (JSON).
  Run/Stop is not in the file and is never changed. Opening a setup needs the Pi to be connected.
- **Actual** under the Frequency field is the frequency the AD9833 is set to: the nearest step of 25 MHz / 2^28 (about 0.093 Hz).
  The error of the module's 25 MHz clock is not included.

### Rebuild the WebAssembly client

Only needed after editing `stream_webClient_wasm.go`.

PowerShell:

```powershell
cd WebClient/Oscilloscope
$env:GOOS="js"; $env:GOARCH="wasm"; go build -o stream_webClient.wasm stream_webClient_wasm.go
Remove-Item Env:GOOS, Env:GOARCH
```

Bash:

```bash
cd WebClient/Oscilloscope
GOOS=js GOARCH=wasm go build -o stream_webClient.wasm stream_webClient_wasm.go
```

### Console client (optional)

To check the server without a browser, run the native Go client (PowerShell shown):

```powershell
cd WebClient/Oscilloscope
$env:LABSOFT_WS_URL = "ws://lab2pi4.local:8080/ws"
go run stream_webClient.go
```

## WebServer

C server for the Raspberry Pi Zero 2W. It samples an **ADS7883** SPI ADC using DMA and streams the data over WebSocket with libwebsockets. See [`WebServer/Oscilloscope/readme.md`](WebServer/Oscilloscope/readme.md) for the data format and the USB gadget setup (headed "RNDIS" in that file; the Pi now uses an **NCM** gadget), and [`WebServer/Oscilloscope/docs/`](WebServer/Oscilloscope/docs) for measurement notes. (STATUS still prints `rndis_*` byte counters; the gadget is NCM.)

The server also drives the oscilloscope front end: the AC/DC relay and the DG409 gain step of each channel, set from the AC Coupling button and Scaling select in the browser. Pins, gain steps, the control frame and calibration are in [`WebServer/Oscilloscope/docs/Oscilloscope_Hardware.md`](WebServer/Oscilloscope/docs/Oscilloscope_Hardware.md).

### Both servers

`WebServer/Makefile` builds the server and starts it. One process on port 8080 serves both instruments: the oscilloscope uses subprotocol `adc-stream` and the function generator uses subprotocol `fg`. Ctrl+C stops it.

```bash
cd ~/LABSoft-v2/WebServer
make && make run
```

`make` compiles as your user. `make run` calls `start-labsoft.sh`, which runs `sudo ./Oscilloscope/rpi_adc_stream_web`. Type your password when sudo asks. Ctrl+C stops the server. Do not run `sudo make run`: that would compile as root.

Both servers are C and use libwebsockets. Building only one is `make -C Oscilloscope` or `make -C FunctionGenerator` from that same directory. Go is used only to build the oscilloscope WebAssembly client, not either server.

### Build

```bash
sudo apt install build-essential libwebsockets-dev git
git clone https://github.com/KatsuTeishoku/LABSoft-v2.git
cd LABSoft-v2/WebServer/Oscilloscope
make
```

`make` builds `rpi_disp_dma`, `rpi_adc_stream` and `rpi_adc_stream_web`. `make clean` removes them.

### Run

```bash
sudo ./rpi_adc_stream_web -W [options]
```

`-W` enables WebSocket streaming, which the WebClient needs. Root is required for DMA and SPI access. The WebSocket port defaults to 8080.

| Option | Meaning |
|---|---|
| `-W` | Enable WebSocket streaming |
| `-P <port>` | WebSocket port (default 8080). `-P` without a number enables the PWM hybrid capture mode |
| `-H` | Hardware DMA capture mode (takes precedence over `-D` and `-P`) |
| `-D` | Paced polled batch capture |
| `-U` | Force single-sample SPI |
| `-K <hz>` | SPI clock in Hz: the 250 MHz core clock divided by an even number. Default 12.5 MHz. See [Choosing the SPI clock](#choosing-the-spi-clock) |
| `-J <0\|1\|2>` | ADC decode shift. Default: measured at start from the ADC data (`-H`); otherwise from `-K` (1 up to 35 MHz, 0 above). Give `-J` only to test a shift |
| `-X <ns>` | Per-sample DMA overhead used for the maximum sample rate (default 985, measured) |
| `-Q <start> <stop> <step>` | Offline rate sweep that measures which sample rates really work for the current `-K` (needs `-H`; feed a sine, triangle or DC input) |
| `-R <rate>` | Initial sample rate in samples/s. The browser can change it unless `-Z` is given |
| `-Z` | Lock the rate to `-R` and the block size to `-N` (ignore rate and Samples changes from the browser) |
| `-N <count>` | Samples per block, 1 to 16,383 (one DMA Lite transfer holds at most 65,535 bytes). The browser can change it unless `-Z` is given |
| `-I <n>` | Number of input channels |
| `-F <n>` | Output data format |
| `-G <fps>` | WebSocket target frame rate |
| `-Y <hz>` | PWM pacing clock in Hz (>= 10000) |
| `-A <cpus>` | CPUs the server runs on, for example `1-3` or `2,3`. Default: every CPU except 0, which takes the hardware interrupts. `-A all` turns pinning off. At 41.667 MHz with the page streaming this cut overruns from 75 to 5 in 12 runs (6 Dec 2026) |
| `-b <2\|3>` | Receive blocks the DMA cycles through with `-H` (default 3). With 3 the server has two block times, not one, to collect a block before the DMA writes over it. At 500 kHz, N 2000, with the page: `-b 2` passed 6 of 8 runs, `-b 3` 8 of 8 (6 Dec 2026). `-b 2` is the original ping-pong |
| `-L` | Lockstep streaming |
| `-C` | Continuous single-sample mode |
| `-S <name>` | Stream into a named pipe (FIFO) |
| `-M <1-4>` / `-E <path>` | Data-gather CSV mode and output path |
| `-T` | Test mode |
| `-B`, `-O`, `-V` | Show buffer info, print stream to stdout, verbose hex output |

The authoritative list is the option handling in `main()` in `WebServer/Oscilloscope/rpi_adc_stream_web.c`.

### Typical run setup

**Hardware**

- Raspberry Pi Zero 2 W with two ADS7883 ADCs (5 V) and the 74HC00 multiplexer on SPI0.
- Power the Pi from its own 5 V / 2 A supply on `PWR IN`, and use a data-only cable to the PC. Powering it from the PC's USB data port made it drop offline.
- Test inputs: an Analog Discovery 2 (or any generator) on both channels, for example a 1 kHz sine, 1 V amplitude, 2.5 V offset. Use a sine, triangle or DC signal for rate tests, not a square wave.

**One-time Pi configuration** (`/boot/config.txt`, then reboot)

```text
core_freq=250
core_freq_min=250
enable_uart=0
```

Also remove `console=serial0,115200` from `/boot/cmdline.txt`. The code assumes a 250 MHz core clock, and the UART pins (GPIO14/15) drive the oscilloscope relays. On this OS the boot files are in `/boot`, not `/boot/firmware`.

**Run the server on the Pi**

```bash
cd ~/LABSoft-v2/WebServer/Oscilloscope
sudo ./rpi_adc_stream_web -W -H -K 12500000 -N 2000 -R 200000
```

| Flag | Value used | Meaning |
|---|---|---|
| `-W` | | WebSocket streaming for the WebClient |
| `-H` | | Hardware DMA capture of both ADCs |
| `-K` | `12500000` | SPI clock 12.5 MHz (documented run / `start-labsoft.sh`; CLI `-K` default if omitted is 1 MHz). Safe up to **266.7 kHz** |
| `-N` | `2000` | Samples per block |
| `-R` | `200000` | Initial sample rate (200 kHz); the browser can change it |

A healthy start prints:

```text
CPU affinity: 1,2,3 (default: off CPU 0, which takes the interrupts)
ADC decode shift check: 7992 samples at 100000 Hz; lowest active bit ADC1 1, ADC2 1
ADC decode shift J=1 (measured at start; the SPI-clock table agrees)
SPI clock: 12500000 Hz (hw max dual-sample rate 266666 Hz)
Capture mode: hardware-DMA (-H demo) | ring=4 | rx_blocks=3 | trailer=ADCT | status=ACK
WebSocket server on port 8080 (subprotocols adc-stream, fg)
Hardware max sample rate: 266666 Hz (dual ADS7883 @ 12500000 Hz SPI, 32 clocks/sample)
```

**Open the oscilloscope on the PC**

```bash
cd LABSoft-v2
python -m http.server 8000
```

Open <http://localhost:8000/WebClient/Oscilloscope/Oscilloscope.html>. Set the **SPI clock** dropdown to the same value as `-K`, then set the sampling rate. A good run shows a clean sine and `Drops: 0` and `Overruns: 0` in the status bar at the bottom.

**Other checks**

- No browser (offline capture, prints decoded values): `sudo ./rpi_adc_stream_web -N 100 -R 20000 -H -K 12500000 -V`
- Faster option: `-K 17857143` (17.857 MHz, up to **333.3 kHz**). Set the browser dropdown to 17.857 MHz as well.
- Power check after a capture: `vcgencmd get_throttled` should print `throttled=0x0`.
- Stop the server with `Ctrl+C`.

| Symptom | Likely cause and fix |
|---|---|
| Readings about 2x too high | Wrong decode shift: do not force `-J` unless you are testing, and keep `-K` at a tested clock |
| Single-sample spikes, rising `Drops` or `Overruns` | Rate too high for the clock: lower the sample rate or see the tested table below |
| Browser cannot connect | Server not running, wrong host in `LABSOFT_WS_URL`, or port 8080 blocked |
| Rate shown differs from the box | The server rounds to a rate the PWM can make and caps at the hardware max |
### Choosing the SPI clock

The SPI clock sets the maximum sample rate. One dual sample (both ADCs) takes 32 SPI clock ticks plus a fixed 985 ns DMA overhead, and the PWM pacing rounds the result down to a rate it can produce:

```text
T_bit    = 1 / f_SCLK
period   = 32 x T_bit + 985 ns
raw_max  = 1e9 / period                       (Hz)
max_rate = largest 4e6 / n  <=  raw_max       (n = whole PWM range)
```

The 985 ns was measured on 5 Dec 2026: at 41.667 MHz the DMA ran flat out at 570.3 kHz, 1.7535 µs per sample of which 0.768 µs is the SPI transfer. Above the formula the data are corrupted, the capture stalls, or the DMA stops following the PWM; no SPI clock goes above about 570 kHz.

The ADC data also reaches the Pi late, which is a different number of bits at each SPI clock, so the 12-bit code is taken from the raw word with a decode shift `J`. Tested on this board on 5 Dec 2026 (`-M 1`, N = 2000, 1 kHz sine; each maximum passed 3 of 3 runs of 15 s with clean data and 0 overruns, and the chip-select rate on GPIO8 was checked with a Digilent AD2):

| `-K` (SPI clock) | `J` that decodes | Max sample rate | Status |
|---|---|---|---|
| 12500000 (12.5 MHz, default) | 1 | 266.7 kHz | Recommended |
| 13888889 (13.889 MHz) | 1 | 285.7 kHz | Works |
| 15625000 (15.625 MHz) | 1 | 307.7 kHz | Works |
| 17857143 (17.857 MHz) | 1 | 333.3 kHz | Works |
| 20833333 (20.833 MHz) | 1 | 363.6 kHz | Works |
| 25000000 (25 MHz) | 1 | 400.0 kHz | Works |
| 31.25 MHz | not reliable | n/a | Not used: ADC2 glitched with every J in one session; in another, J = 1 passed only up to 200 kHz |
| 41666667 (41.667 MHz) | 0 | 500 kHz (formula) | Fastest. 400 kHz passed 3 of 3 with 0 overruns; at 500 kHz the data stay clean; with the page, the server pinned off CPU 0 and `-b 3` (the defaults since 6 Dec) it passed 16 of 16 runs; asked for 571.4 kHz the DMA runs at its own limit, about 570.8 kHz, clean in 3 of 3 |

With the oscilloscope page open and streaming (one tab over USB, server pinned off CPU 0, the default since 6 Dec 2026), the same maximums held 3 of 3 at every clock up to 25 MHz. At 41.667 MHz the page-connected maximum is 444.4 kHz: 500 kHz and 571.4 kHz passed 2 of 3, the failing run losing one or two buffers. Without pinning, the page cost one rate step at most clocks.

The ADC data delay can differ between sessions, so with `-H` the server measures `J` at startup: it captures 4 blocks and takes the lowest bit that changes in the data (the ADC's noise moves the code's last bit). It falls back to the SPI-clock table when the input is flat, the two ADCs disagree, or the data do not fit any `J` (then it warns that the clock may not be decodable, as at 31.25 MHz). Feed a signal or at least a noisy DC level when starting the server. To measure a clock yourself:

```bash
sudo ./rpi_adc_stream_web -H -K 17857143 -Q 100000 340000 20000
```

Above about 200 kHz the PWM can only produce certain rates (for example 235.3, 250, 266.7, 285.7 and 307.7 kHz), so a requested rate is rounded to the nearest one. The SPI clock dropdown in the browser only changes the client's rate estimate; the Pi's real clock is whatever `-K` it was started with, so keep the two the same.

## Development workflow

All code is edited on the PC in this repository and pushed to GitHub. The Raspberry Pi only pulls and builds.

**On the PC:** edit, commit and push as usual.

**On the Raspberry Pi (first time):**

```bash
cd ~
git clone https://github.com/KatsuTeishoku/LABSoft-v2.git
cd LABSoft-v2/WebServer/Oscilloscope
make clean && make
```

**On the Raspberry Pi (after each push):**

```bash
cd ~/LABSoft-v2 && git pull --ff-only && cd WebServer/Oscilloscope && make clean && make
```

Do not edit files on the Pi, so a pull never conflicts. Compiled binaries and `.exe` files are not tracked (see `.gitignore`).
## Credits and license

- **LABSoft** by [glenbenatiro](https://github.com/glenbenatiro/LABSoft): the original LABSoft, a C++ GUI application for Lab in a Box (a Raspberry Pi-powered electronics trainer kit). This project builds on it: the LABSoft name, the instrument design and the `LAB_*` / `LABSoft_Presenter_*` source files in `WebServer/Oscilloscope/` come from or follow that work.
- **Raspberry Pi DMA and streaming code** in `WebServer/Oscilloscope/` (`rpi_dma_utils.c`, `rpi_adc_stream.c`) is adapted from Jeremy P Bentham's ([iosoft](https://iosoft.blog)) Raspberry Pi ADC work (Apache License 2.0), reworked here for the ADS7883. Original copyright and license notices are kept in the source files.

Copyright 2026 KatsuTeishoku. This project is licensed under the Apache License 2.0; see [`LICENSE`](LICENSE). The `LAB_*` and `LABSoft_Presenter_*` files follow glenbenatiro's LABSoft, which lists no license, so check with its author before redistributing those files.
