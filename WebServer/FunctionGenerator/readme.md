# Function Generator WebServer

C + Go + WebSocket backend for the Lab in a Box function generator on a Raspberry Pi Zero 2W.

```
Browser (Function Generator.html)
   |  JSON over WebSocket  ws://<pi>:8081/ws
fg_server (Go)         validates the JSON, keeps no hardware state of its own
   |  one text line per command on stdin / stdout
rpi_fg (C)             AD9833 driver, bit-banged SPI on GPIO 13 / 6 / 4
   |
AD9833 module (J1) -> R5 -> LF412 amplitude / offset stage -> J2 output
```

This is the same split as the oscilloscope's `stream_webServer.go` (Go relays a C program).
The C helper is the only part that touches the GPIO, and it works without the Go side.

## Hardware

Taken from LABSoft v1 (`LAB_Constants.h`, `AD9833.cpp`) and checked against the Aug 2025
KiCad schematic `signal-generator-ckt.kicad_sch`.

| AD9833 module pin (J1) | Signal | Pi GPIO |
|---|---|---|
| 1 | OUT | to R5 (1 kΩ) and the LF412 stage |
| 2 | AGND | |
| 3 | FSYNC (chip select, active low) | GPIO13 |
| 4 | SCLK | GPIO6 |
| 5 | SDATA | GPIO4 |
| 6 | DGND | |
| 7 | VCC | +5 V |

- One AD9833, so one channel. 25 MHz module clock, as in v1.
- SPI mode 2 (SCLK idles high, data latched on the falling edge), 16-bit words, MSB first, bit-banged at 50 kHz (v1's `IC_FREQUENCY`).
- Frequency range 0.1 Hz to 12.5 MHz (MCLK / 2), as in v1. The 28-bit tuning word gives a step of 25 MHz / 2^28 = 0.093 Hz, so the real frequency can differ from the requested one by up to half a step. The server reports both (`frequency`, `actualFrequency`).
- GPIO4, 6 and 13 are free of the oscilloscope's pins, so both servers can run at once.

### Amplitude and offset are not software controlled

In the Aug 2025 schematic they are analog knobs, not digipots (the 2022 netlist in the circuit folder is out of date):

| Control | Part | Effect |
|---|---|---|
| Amplitude | RV6 (50 kΩ) | feedback resistor of the first LF412 stage (inverting, Rin = R5 = 1 kΩ) |
| Offset | RV7 (10 kΩ) across ±12 V through R2/R4 | bias of the second stage, about ±6 V at the wiper, doubled at the output |
| Offset trim | RV8 (10 kΩ) via R11 | cancels the AD9833's own DC level in the first stage |

So the server controls waveform, frequency, phase and run/stop only. This matches what the Function Generator page offers.

## Behaviour

| Browser action | AD9833 |
|---|---|
| Stop (and power-up) | RESET set: output held at mid-scale |
| Run | RESET cleared |
| Sine / Triangle / Square | MODE and OPBITEN bits (square is the MSB at the full frequency, DIV2 = 1) |
| DC | RESET set, even while running |
| Frequency / Period | 28-bit word written as two consecutive 14-bit writes (B28 = 1), no glitch |

Starts stopped, sine, 1 kHz. The helper puts the chip in RESET when it exits.

## Protocol

Browser to server (what `FunctionGenerator.js` sends):

```json
{"cmd":"fg.getState",     "channel":0}
{"cmd":"fg.run",          "channel":0}
{"cmd":"fg.stop",         "channel":0}
{"cmd":"fg.setFrequency", "channel":0, "frequency":1000}
{"cmd":"fg.setPeriod",    "channel":0, "period":0.001}
{"cmd":"fg.setWaveType",  "channel":0, "waveType":"sine"}
{"cmd":"fg.setPhase",     "channel":0, "phase":90}
```

`waveType` is `sine`, `triangle`, `square` or `dc`. `fg.setPhase` is not used by the page yet.

Server to browser, sent to every client after each change and once on connect:

```json
{"type":"fg.state","channel":0,"enabled":true,"waveType":"sine","frequency":1000,"actualFrequency":999.961048,"period":0.001,"phase":0}
{"type":"fg.error","channel":0,"message":"frequency out of range (0.1 .. 12500000 Hz)"}
```

Helper line protocol (`rpi_fg`): `RUN`, `STOP`, `WAVE <name>`, `FREQ <hz>`, `PERIOD <s>`, `PHASE <deg>`, `GET`, `QUIT`; replies `STATE enabled=<0|1> wave=<name> freq=<hz> actual=<hz> phase=<deg>` or `ERR <message>`. The Go side only forwards validated numbers and whitelisted wave names.

## Build and run on the Pi

The helper needs the user to be in the `gpio` group (it uses `/dev/gpiomem`, no root).

```bash
cd ~/LABSoft-v2/WebServer/FunctionGenerator
make
```

Try the hardware without a browser:

```bash
./rpi_fg
```

Then type, for example: `FREQ 1000`, `WAVE sine`, `RUN`, `STOP`, `QUIT`.

Build and start the WebSocket server from `WebServer/FunctionGenerator`, so it can find `./rpi_fg` (needs Go 1.22 or newer on the Pi):

```bash
cd ~/LABSoft-v2/WebServer/FunctionGenerator
(cd fg_server && go build -o fg_server .)
./fg_server/fg_server
```

Without Go on the Pi, cross-compile on the PC (PowerShell). The binary lands in `fg_server/`:

```powershell
cd WebServer\FunctionGenerator\fg_server
$env:GOOS="linux"; $env:GOARCH="arm"; $env:GOARM="7"; go build -o fg_server .
Remove-Item Env:GOOS,Env:GOARCH,Env:GOARM
```

`fg_server` runs `./rpi_fg` from the current folder. Options: `-addr :8081`, `-helper <path>`, `-f <startup Hz>`; anything after `--` goes to the helper (`-m <mclk Hz>`, `-b <spi baud>`).

Open the page with `?pi=<pi-address>`, for example
`http://localhost:8000/WebClient/FunctionGenerator/Function%20Generator.html?pi=192.168.43.98`.

## Testing without hardware

`make sim` builds `rpi_fg_sim`, which prints every 16-bit AD9833 word to stderr instead of using the GPIO. On Windows (MinGW):

```powershell
gcc -std=gnu99 -DFG_SIM -o rpi_fg_sim.exe rpi_fg.c ad9833.c -lm
cd fg_server; go run . -helper ..\rpi_fg_sim.exe
```

Word check: 1 kHz gives tuning word 10737, so `0x69F1` (FREQ0 + LSW) then `0x4000` (FREQ0 + MSW).

Both servers can be built and started from the parent directory instead of the steps above:

```bash
cd ~/LABSoft-v2/WebServer
make
make run
```

## Bench check with an Analog Discovery 2

Connect the function generator terminal J2 to the AD2 oscilloscope, Channel 1:

- J2 signal (SG_OUT) to Scope CH1 positive, the orange wire (1+)
- J2 ground to Scope CH1 negative, the orange-white wire (1-)

The AD2 scope input accepts ±25 V, and this output stage runs from ±12 V, so that connection is within its range. Start with the amplitude knob low and the offset knob near the middle, or the trace sits off screen. In WaveForms use DC coupling, about 1 V/div and 500 µs/div, then Run a 1 kHz sine. Square, triangle, and Stop (a flat line) follow.

## Not verified on hardware yet

The tuning words, control bits and the protocol were checked in simulation only.
