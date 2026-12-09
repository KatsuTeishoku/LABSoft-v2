# Function Generator WebServer

C WebSocket backend for the Lab in a Box function generator on a Raspberry Pi. Same arrangement as the oscilloscope server: libwebsockets inside one C program. Go is not part of this server. The browser page is `WebClient/FunctionGenerator/FunctionGenerator.js` (no local waveform preview; controls only). Oscilloscope page: `WebClient/Oscilloscope/Oscilloscope.html`.

```
Browser (Function Generator.html)  subprotocol "fg"
Browser (Oscilloscope.html)        subprotocol "adc-stream"
   |  WebSocket  ws://<pi>:8080/ws
rpi_adc_stream_web (C, libwebsockets)
   |                          \
ADS7883 oscilloscope           AD9833 on GPIO 13 / 6 / 4
                               -> R5 -> LF412 amplitude / offset stage -> J2 output
```

`rpi_fg_web` is the same function-generator protocol on its own port, for trying the generator without the oscilloscope. `make run` does not start it.

`rpi_fg` is the same driver with a terminal prompt, for checking the hardware without a browser.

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

So the server controls waveform, frequency, phase and run/stop only. This matches what the Function Generator page offers. Amplitude and offset are explained in the page footer; they are adjusted on the module potentiometers, not in the browser.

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

`rpi_fg_web` accepts only channel 0 and the wave names `sine`, `triangle`, `square` and `dc`. The terminal helper `rpi_fg` takes `RUN`, `STOP`, `WAVE <name>`, `FREQ <hz>`, `PERIOD <s>`, `PHASE <deg>`, `GET` and `QUIT`.

## Build and run on the Pi

The helper needs the user to be in the `gpio` group (it uses `/dev/gpiomem`, no root).

```bash
cd ~/LABSoft-v2/WebServer/FunctionGenerator
make
```

Try the hardware without a browser:

```bash
sudo ./rpi_fg
```

Then type, for example: `FREQ 1000`, `WAVE sine`, `RUN`, `STOP`, `QUIT`.

The normal server is `rpi_adc_stream_web` in `WebServer/Oscilloscope`. It listens on port 8080 and includes this function generator. `make run` starts it with sudo:

```bash
cd ~/LABSoft-v2/WebServer
make && make run
```

`make` here also builds `rpi_fg_web`, which serves only the function generator. It needs `libwebsockets-dev`. Options: `-P <port>` (default 8081), `-f <startup Hz>`, `-m <mclk Hz>`, `-b <spi baud>`. Do not run it at the same time as `rpi_adc_stream_web` if you point it at port 8080.

Open the page with `?pi=<pi-address>`, for example
`http://localhost:8000/WebClient/FunctionGenerator/Function%20Generator.html?pi=192.168.43.98`.

## Testing without hardware

`make sim` builds `rpi_fg_sim`, which prints every 16-bit AD9833 word to stderr instead of using the GPIO. On Windows (MinGW):

```powershell
gcc -std=gnu99 -DFG_SIM -o rpi_fg_sim.exe rpi_fg.c ad9833.c -lm
gcc -std=gnu99 -DFG_SIM -DFG_PARSE_TEST -o fg_parse_test.exe rpi_fg_web.c ad9833.c -lm
```

Word check: 1 kHz gives tuning word 10737, so `0x69F1` (FREQ0 + LSW) then `0x4000` (FREQ0 + MSW).

Both servers can be built and started from the parent directory instead of the steps above:

```bash
cd ~/LABSoft-v2/WebServer
make && make run
```

## Bench check with an Analog Discovery 2

Connect the function generator terminal J2 to the AD2 oscilloscope, Channel 1:

- J2 signal (SG_OUT) to Scope CH1 positive, the orange wire (1+)
- J2 ground to Scope CH1 negative, the orange-white wire (1-)

The AD2 scope input accepts ±25 V, and this output stage runs from ±12 V, so that connection is within its range. Start with the amplitude knob low and the offset knob near the middle, or the trace sits off screen. In WaveForms use DC coupling, about 1 V/div and 500 µs/div, then Run a 1 kHz sine. Square, triangle, and Stop (a flat line) follow.

## Hardware check (6 Dec 2026)

Tuning words, control bits and the protocol were first checked in simulation. On 6 Dec 2026 the same AD9833 board was measured for v1 and v2 with an Analog Discovery 2: same frequency word, Vpp agrees, command-to-chip median **12.4 ms (v1) against 2.9 ms (v2)**.
