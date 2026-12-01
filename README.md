# LABSoft-v2

Browser-based lab instruments (oscilloscope and function generator) that display data streamed over WebSocket from a Raspberry Pi Zero 2W sampling an ADS7883 ADC.

```mermaid
flowchart LR
  A[ADS7883 ADC] -->|SPI + DMA| B[Raspberry Pi Zero 2W<br/>WebServer: rpi_adc_stream_web]
  B -->|WebSocket :8080/ws| C[WebClient<br/>Go/WASM + JS + WebGL]
  C --> D[Oscilloscope]
  C --> E[Function Generator]
```

## Repository layout

```text
LABSoft-v2/
  README.md
  sync-webserver.ps1   Copies the Pi's WebServer source into WebServer/ (see Development workflow)
  WebClient/           Browser front end
  WebServer/           Raspberry Pi Zero 2W backend
```

## Quick start

1. **On the Pi:** build and start the server with WebSocket streaming enabled (see [WebServer](#webserver)).
2. **On your PC:** serve `WebClient/` and open the page (see [WebClient](#webclient)).
3. The client connects to `ws://lab2pi0host.local:8080/ws` by default.

## WebClient

| File | Purpose |
|---|---|
| `LABSoft.html` | Main entry page |
| `Oscilloscope.html` / `Oscilloscope.js` / `Oscilloscope.css` | Oscilloscope UI (WebGL plot, software triggering, measurement cursors) |
| `Function Generator.html` / `FunctionGenerator.js` / `Function Generator.css` | Function generator UI |
| `stream_webClient_wasm.go` -> `stream_webClient.wasm` | WebSocket client compiled to WebAssembly |
| `wasm_exec.js`, `wasm-loader.js` | Go WASM runtime and loader |
| `adc_stream_metrics_client.html` | ADC stream metrics client (standalone page) |
| `stream_webClient.go` | Native Go console client (not built for the browser). Reads the server URL from the `LABSOFT_WS_URL` environment variable |
| `DOCS/` | Design notes, e.g. [software triggering and data path](WebClient/DOCS/Software_Triggering_and_WebClient.md) |

### Run

Serve the `WebClient` folder with any static web server, then open a page in your browser:

```bash
cd WebClient
python -m http.server 8000
```

- Main page: <http://localhost:8000/LABSoft.html>
- Oscilloscope: <http://localhost:8000/Oscilloscope.html>
- Function generator: <http://localhost:8000/Function%20Generator.html>

By default the client connects to `ws://lab2pi0host.local:8080/ws`. To use a different address, set it before the scripts load:

```html
<script>window.LABSOFT_WS_URL = "ws://<pi-address>:8080/ws";</script>
```

(`LABSOFT_FG_WS_URL` does the same for the function generator page.)

### Rebuild the WebAssembly client

Only needed after editing `stream_webClient_wasm.go`.

PowerShell:

```powershell
cd WebClient
$env:GOOS="js"; $env:GOARCH="wasm"; go build -o stream_webClient.wasm stream_webClient_wasm.go
Remove-Item Env:GOOS, Env:GOARCH
```

Bash:

```bash
cd WebClient
GOOS=js GOARCH=wasm go build -o stream_webClient.wasm stream_webClient_wasm.go
```

### Console client (optional)

To check the server without a browser, run the native Go client (PowerShell shown):

```powershell
cd WebClient
$env:LABSOFT_WS_URL = "ws://lab2pi0host.local:8080/ws"
go run stream_webClient.go
```

## WebServer

C server for the Raspberry Pi Zero 2W. It samples an **ADS7883** SPI ADC using DMA and streams the data over WebSocket with libwebsockets. See [`WebServer/readme.md`](WebServer/readme.md) for the data format and RNDIS (USB network) setup, and [`WebServer/docs/`](WebServer/docs) for measurement notes.

### Build

```bash
sudo apt install build-essential libwebsockets-dev
cd WebServer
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
| `-K <hz>` | SPI clock in Hz (clamped to the supported range) |
| `-R <rate>` | Sample rate in samples/s |
| `-N <count>` | Samples per block |
| `-I <n>` | Number of input channels |
| `-F <n>` | Output data format |
| `-G <fps>` | WebSocket target frame rate |
| `-Y <hz>` | PWM pacing clock in Hz (>= 10000) |
| `-L` | Lockstep streaming |
| `-C` | Continuous single-sample mode |
| `-S <name>` | Stream into a named pipe (FIFO) |
| `-M <1-4>` / `-E <path>` | Data-gather CSV mode and output path |
| `-T` | Test mode |
| `-B`, `-O`, `-V` | Show buffer info, print stream to stdout, verbose hex output |

The authoritative list is the option handling in `main()` in `WebServer/rpi_adc_stream_web.c`.

## Development workflow

- **WebClient** is edited on the PC in this repo.
- **WebServer** is edited on the Raspberry Pi (opened in Cursor over a Samba share). The Pi keeps its own local git history for day-to-day commits; it is a separate repo and is not pushed to GitHub directly.
- To publish server changes, run `.\sync-webserver.ps1` on the PC. It copies the Pi's source into `WebServer/` (skipping binaries and the Pi's `.git`), then commit and push from the PC. Use `-DryRun` to preview.

Do not edit `WebServer/` on the PC; the next sync will overwrite it. Compiled binaries and `.exe` files are not tracked (see `.gitignore`).

## Credits and license

The Raspberry Pi DMA/streaming code in `WebServer/` is adapted from Jeremy P Bentham's Raspberry Pi ADC work (Apache License 2.0), reworked here for the ADS7883. Original copyright and license notices are kept in the source files. Check them before reusing or redistributing that code.
