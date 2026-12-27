# Oscilloscope module: hardware, GPIO and control

Source: `osc.kicad_sch` (KiCad 9 netlist export of the combined board with the ADS7883) and the
LABSoft v1 constants (`LAB_Constants.h`, `LAB_Oscilloscope.cpp`, `LAB_Defaults.cpp`). The board is
the same as LABSoft v1 except for the ADC: two **ADS7883** (12-bit, 5 V) replace the MCP33111.

## Signal path (per channel)

```text
input (J2 / J3)
  -> reed relay U9 / U10         DC coupled: coil energised; AC coupled: coil released, through C28 / C27 (10 nF)
  -> 510k / 510k attenuator      R40/R41 (CH1), R50/R51 (CH2), 8 pF compensation + trimmer TRM1 / TRM2   (x0.5)
  -> U1A / U2A buffer            LF412, node S1B_1 / S1B_2
  -> DG409 U5 / U6 mux           step chosen by A0, A1 from the Pi
       step 0: U3B / U4B gain stage x2 (R17, R18 = 1k), then U3A / U4A x2     mux stage x4
       step 1: divider R3/R9 = 1/2, then U3A / U4A x2              mux stage x1
       step 2: divider R4/R10 = 1/4, then U3A / U4A x2             mux stage x0.5
       step 3: divider R5/R11 = 1/8 (0.1254), then U3A / U4A x2    mux stage x0.25
  -> offset: VOFF_1 / VOFF_2 (RV1 / RV2) sets 0 V input to ADC mid-scale
  -> U3A / U4A output (node ADC_1 / ADC_2, BAT54W clamps D7/D8), R60 / R70 22 ohm, C34 / C37 1 nF
  -> ADS7883 U13 / U14 (VA = +5 V)
```

Total input-to-ADC gain (nominal), which is what the Scaling select shows:

| Mux step (A1 A0) | Scaling label | Gain | ADC span (+-2.5 V) is an input range of |
|---|---|---|---|
| 0 (00) | x2 | 2 | +-1.25 V |
| 1 (01) | x0.5 (default) | 0.5 | +-5 V |
| 2 (10) | x0.25 | 0.25 | +-10 V |
| 3 (11) | x0.125 | 0.125 | +-20 V |

Each label is one hardware step. LABSoft v1 labels the same four steps by the mux stage alone
(x4, x1, x0.5, x0.25, with x1 as default); v2 shows the total gain, which includes the 0.5 input
attenuator, and has no `x1` option.

## Raspberry Pi pins used by the oscilloscope

All pins are on the 40-pin header `J4` of the oscilloscope board.

| Function | BCM | J4 pin | Net | Notes |
|---|---|---|---|---|
| ADC chip select | GPIO8 | 24 | `SPI0_CS_N` | to U13 and U14 pin 6 |
| ADC data (MISO) | GPIO9 | 21 | `SPI0_MISO` | from the 74HC00 stage U11 (SDO_1, SDO_2) |
| MOSI | GPIO10 | 19 | `SPI0_MOSI` | feeds the 74HC00 gates U11 / U12 |
| SCLK | GPIO11 | 23 | `SPI0_SCLK` | through U12 to SCLK_1, SCLK_2 |
| CH1 mux A0, A1 | GPIO27, GPIO22 | 13, 15 | `A0_1`, `A1_1` | U5 pins 1, 16 |
| CH2 mux A0, A1 | GPIO23, GPIO24 | 16, 18 | `A0_2`, `A1_2` | U6 pins 1, 16 |
| CH1 AC/DC relay | GPIO14 | 8 | `DC_AC_SEL_1` | coil to +5 V through D5, active low |
| CH2 AC/DC relay | GPIO15 | 10 | `DC_AC_SEL_2` | coil to +5 V through D6, active low |
| Power | | 1, 17 (3.3 V), 2, 4 (5 V) | | grounds on pins 6, 9, 14, 20, 25, 30, 34, 39 |

The other `J4` pins (GPIO2, 3, 4, 5, 6, 7, 12, 13, 16 to 21, 25, 26) go to the function generator, digital
circuit checker, logic analyzer and `J5` / `J6`. The oscilloscope server does not touch them.

### Relay drive

The relay coil sits between +5 V and the GPIO pin, so the pin only ever sinks current:

- **DC coupling:** pin is an output driven low (coil energised).
- **AC coupling:** pin is an input, floating (coil released, signal passes the series capacitor).

**A released pin is above the Pi's limit.** The coil pulls it to almost 5 V: 4.97 V on GPIO14 (pin 8) and 4.88 V on GPIO15
(pin 10), measured on 27 Dec 2026; the Pi's GPIO limit is 3.3 V. Avoid AC coupling until the board has a transistor or
open-drain driver between each pin and its coil. To keep the pins low the rest of the time:

- the server leaves both pins driven low when it exits (v0.80);
- the Pi drives them low from power-on with this line in the `[all]` section of `/boot/firmware/config.txt`:

```text
gpio=14,15=op,dl
```

Never drive these pins high. GPIO14 and GPIO15 are the UART pins, so the Pi needs `enable_uart=0` and
`console=serial0,115200` removed from `cmdline.txt` (see the main README).

## Server (`rpi_adc_stream_web`)

On start it sets both channels to the power-on state, **DC coupling, mux step 1 (x0.5)**, and prints a
`Front end:` line. On exit it leaves both relay pins driven low (DC coupling), see Relay drive above.

The WebSocket control frame `ADCC` has a new opcode (v0.67, feature bit `0x100`):

| Opcode | Field | Meaning |
|---|---|---|
| 7 `FRONTEND` | `sample_rate` | channel: 0 = CH1, 1 = CH2 |
| | `sample_count` | mux step 0..3 |
| | `flags` | bit 0: 0 = DC, 1 = AC |

The `STATUS` frame gets a trailing 32-bit `frontend` word at byte offset 64 (frame is 68 bytes):

| Bits | Meaning |
|---|---|
| 0 to 1 | CH1 mux step |
| 2 | CH1 AC coupling |
| 4 to 5 | CH2 mux step |
| 6 | CH2 AC coupling |
| 31 | set when the front end GPIO is initialised |

Older clients ignore the extra bytes. The browser compares the word with its own state on every `STATUS` and
sends the state again if they differ (for example after a server restart).

## Client (`Oscilloscope.html` / `Oscilloscope.js` / `Oscilloscope_Settings.js`)

- **AC Coupling** button per channel (highlighted = AC) and the **Scaling** select send the `FRONTEND` frame.
- By default the plot shows the voltage at the ADC, like LABSoft v1:
  `(ADC volts - mid-scale - zero offset) / gain correction`. The
  Scaling step is therefore visible in the trace size (a 1 V sine reads 2 V peak at x2, 0.5 V at x0.5,
  0.25 V at x0.25 and 0.125 V at x0.125). v1 never divides the step's gain out either.
- `LABSOFT_frontEnd.setInputReferred(true)` switches to input volts instead:
  `(ADC volts - mid-scale - zero offset) / (nominal gain * gain correction)`. The trace then keeps its size
  when the Scaling step changes; the plot is held until the first frame captured at the new gain arrives.
  Range (V/div) and Vertical Offset only affect the display in both modes.
- **Gain correction** (measured gain / nominal gain), built into the page (`FRONTEND_BOARD_GAIN` in `Oscilloscope.js`)
  and applied in both modes. Measured on our board against the AD2 on 27 Dec 2026; **another board needs its own values**:

| | x2 | x0.5 | x0.25 | x0.125 |
|---|---|---|---|---|
| CH1 | 1.014 | 1.013 | 1.036 | 1.039 |
| CH2 | 1.043 | 1.039 | 1.061 | 1.045 |

- The correction makes the channels and steps agree. The level common to both channels still drifts by up to 0.3 dB
  between sessions. Only what the page shows is corrected (trace, cursor, trigger level); recordings made from
  the raw stream and the server's CSV files are not.
- Your own calibration is stored in the browser (`localStorage`) per channel and per step (offset 0 by default) and
  replaces the built-in value.
- **Settings** in the page's menu opens the calibration window (v1: Settings > Calibration). The fields are a draft:
  the plot changes only on **Apply**, which also saves the values in that browser.

| In the window | What it does | LABSoft v1 |
|---|---|---|
| Enable calibration | off = raw ADC volts, no zero offset or gain correction | Enable calibration |
| Zero offset (V) | reading at the ADC with the input at 0 V; **subtracted** (-2.5 to 2.5 V) | Vertical Offset Corrector, which v1 **adds** |
| Gain | measured gain / nominal gain; the reading is **divided** by it (0.5 to 2) | Scaling Corrector to Unity, which v1 **multiplies** by |
| Show voltage | at the ADC (default) or at the input | Scaling Corrector to Actual |
| ADC Vref | shown only; the server reports it. A change would scale the reading exactly like Gain does | ADC Vref |
| Measure zero | fills the zero offset of the Scaling step in use; connect the input to GND first | not in v1 |
| Load factory | the built-in gains above and zero offsets 0 | Load factory |
| Open file, Save to file | `.labcalibration` in JSON, for moving values to another browser | same extension, other format: v1 files are refused |

- The same from the browser console, with the input at 0 V or a known voltage:

```js
LABSOFT_frontEnd.calibrateZero(1)            // zero offset of CH1 at the selected step
LABSOFT_frontEnd.setGainCorrection(1, 1.02)  // gain correction of CH1 at the selected step
LABSOFT_frontEnd.setBypass(true)             // ADC fed directly: no gain or offset correction
LABSOFT_frontEnd.setInputReferred(true)      // plot input volts (gain divided out); false = ADC volts (default)
LABSOFT_frontEnd.resetCalibration()          // back to the built-in gains, zero offsets 0
```

## Limits

v2 keeps its own measured results (250 kHz maximum sample rate at 12.5 MHz SPI, ADS7883 12-bit, SPI clock
rules in the main README). The remaining LABSoft v1 limits still apply: 100 uV to 5 V per division
(the Range field), +-25 V trigger and offset range.

## First test on the board (nothing connected to the inputs)

1. `cd ~/LABSoft-v2 && git pull --ff-only && cd WebServer/Oscilloscope && make`, then start the server as usual. Check the
   `Front end:` line.
2. With a multimeter on `DC_AC_SEL_1` (GPIO14, J4 pin 8): about 0.3 V in DC (coil energised). In AC it rises to almost 5 V.
3. Only on a board with a relay driver: toggle AC Coupling per channel and listen for the relay click.
4. Probe `A0_1`, `A1_1`, `A0_2`, `A1_2`: each Scaling step must give the A1 A0 pattern in the table above.
5. Feed 1 V DC into each channel and check the reading at each step: 0.5 V at x0.5, 0.25 V at x0.25, 0.125 V at
   x0.125 and 2 V at x2 (the ADC clips at +-2.5 V, i.e. above 1.25 V input at x2). With `LABSOFT_frontEnd.setInputReferred(true)` every step reads 1 V.
