# LABSoft-v2

Browser-based lab instruments (oscilloscope and function generator) that stream data over WebSocket from a Raspberry Pi Zero 2W.

```text
LABSoft-v2/
  WebClient/   Browser front end (HTML/JS/CSS + Go/WebAssembly WebSocket client)
  WebServer/   Raspberry Pi Zero 2W backend (ADC streaming over WebSocket)
```

## WebClient

| File | Purpose |
|---|---|
| `LABSoft.html` | Main entry page |
| `Oscilloscope.html` / `.js` / `.css` | Oscilloscope UI (WebGL plot, software triggering, cursors) |
| `Function Generator.html` / `FunctionGenerator.js` / `.css` | Function generator UI |
| `stream_webClient_wasm.go` -> `stream_webClient.wasm` | WebSocket client compiled to WebAssembly |
| `wasm_exec.js`, `wasm-loader.js` | Go WASM runtime and loader |
| `DOCS/` | Design notes (e.g. software triggering and data path) |

### Run

Serve the `WebClient` folder with any static web server, then open the page in a browser:

```bash
cd WebClient
python -m http.server 8000
# open http://localhost:8000/LABSoft.html
```

By default the client connects to `ws://lab2pi0host.local:8080/ws`. Override it before the scripts load:

```html
<script>window.LABSOFT_WS_URL = "ws://<pi-address>:8080/ws";</script>
```

### Rebuild the WebAssembly client

```bash
cd WebClient
GOOS=js GOARCH=wasm go build -o stream_webClient.wasm stream_webClient_wasm.go
```

PowerShell:

```powershell
cd WebClient
$env:GOOS="js"; $env:GOARCH="wasm"; go build -o stream_webClient.wasm stream_webClient_wasm.go
Remove-Item Env:GOOS, Env:GOARCH
```

## WebServer

C server for the Raspberry Pi Zero 2W. It samples an **ADS7883** SPI ADC using DMA and streams the data with libwebsockets. See [`WebServer/readme.md`](WebServer/readme.md) for the data format and RNDIS setup.

```bash
sudo apt install libwebsockets-dev
cd WebServer
make            # builds rpi_disp_dma, rpi_adc_stream, rpi_adc_stream_web
sudo ./rpi_adc_stream_web [options]
```

`rpi_adc_stream_web` takes command-line options (channels, sample count, SPI rate, WebSocket port, and more); see `main()` in `rpi_adc_stream_web.c`. The WebSocket port defaults to 8080.

## Development workflow

- **WebClient** is edited on the PC in this repo.
- **WebServer** is edited on the Raspberry Pi (opened in Cursor over a Samba share). The Pi keeps its own local git history for day-to-day commits; it is a separate repo and is not pushed to GitHub directly.
- To publish server changes, run `.\sync-webserver.ps1` on the PC. It copies the Pi's source into `WebServer/` (skipping binaries and the Pi's `.git`), then commit and push from the PC. Use `-DryRun` to preview.

Do not edit `WebServer/` on the PC; the next sync will overwrite it.

## Credits and license

The Raspberry Pi DMA/streaming code in `WebServer/` is adapted from Jeremy P Bentham's Raspberry Pi ADC work (Apache License 2.0), reworked here for the ADS7883. Original copyright and license notices are kept in the source files. Check them before reusing or redistributing that code.
