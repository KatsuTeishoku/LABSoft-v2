# Data Gather Mode 1 (-M 1) — Equations for PowerPoint

Copy each LaTeX block into **Insert → Equation** (Alt+=) in Microsoft PowerPoint.

Reference: `rpi_adc_stream_web.c` v0.43, record types **DG1** (per-sample) and **DG1H** (hardware DMA buffer).

---

## 1. System constants

```latex
f_{\mathrm{PWM}} = 1 \times 10^{6}\ \mathrm{Hz}
```

```latex
f_{\mathrm{SPI}} = 1 \times 10^{6}\ \mathrm{Hz}
```

```latex
N_{\mathrm{clk}} = 32
```

```latex
V_{\mathrm{ref}} = 5.0\ \mathrm{V}
```

```latex
R_{\mathrm{max}} = \frac{f_{\mathrm{SPI}}}{N_{\mathrm{clk}}} = 31{,}250\ \mathrm{Hz}
```

---

## 2. Sample rate and PWM range

```latex
R_s = \min\!\left(R_{\mathrm{request}},\ R_{\mathrm{max}}\right)
```

```latex
T_s = \frac{1}{R_s}
```

```latex
\text{pwm\_range} = \frac{2 f_{\mathrm{PWM}}}{R_s}
```

---

## 3. DG1 per-sample theory (polled / -D / -P)

```latex
t_{\mathrm{spi,theory}} = \frac{N_{\mathrm{clk}}}{f_{\mathrm{SPI}}} = 32\ \mu\mathrm{s}
```

```latex
T_{\mathrm{theory}} = \frac{10^{6}}{R_s}\ \mu\mathrm{s}
```

```latex
t_{\mathrm{pace,theory}} = \max\!\left(0,\ T_{\mathrm{theory}} - t_{\mathrm{spi,theory}}\right)
```

```latex
t_{\mathrm{period}} = t_{\mathrm{spi}} + t_{\mathrm{pack}} + t_{\mathrm{pace}}
```

### DG1 measured columns

| CSV column | Symbol | Meaning |
|------------|--------|---------|
| `spi_us` | \(t_{\mathrm{spi}}\) | Polled SPI transfer time |
| `pack_us` | \(t_{\mathrm{pack}}\) | Pack raw word into buffer |
| `pace_us` | \(t_{\mathrm{pace}}\) | PWM wait (-P) or usleep (-D) |
| `dma_a_us` | \(t_{\mathrm{DMA,A}}\) | = `pace_us` when capture_mode = PWM hybrid |
| `dma_b_us` | \(t_{\mathrm{DMA,B}}\) | 0 (SPI not on DMA B in DG1) |
| `dma_c_us` | \(t_{\mathrm{DMA,C}}\) | 0 (SPI not on DMA C in DG1) |
| `proc_us` | \(t_{\mathrm{proc}}\) | = `pack_us` for DG1 |
| `unpack_us` | \(t_{\mathrm{unpack}}\) | Raw → ADC1/ADC2 extract |
| `volt_us` | \(t_{\mathrm{volt}}\) | Float voltage calculation |

### Capture mode values (DG1)

```latex
\text{capture\_mode} =
\begin{cases}
0 & \text{single-SPI (default } -W \text{)} \\
1 & \text{software paced (} -D \text{)} \\
2 & \text{PWM hybrid (} -P \text{)}
\end{cases}
```

---

## 4. ADC unpack and voltage

```latex
w_i = (\mathrm{ADC1}_i \ll 18) \;\|\; \big((\mathrm{ADC2}_i \ll 2) \land 0xFFFF\big)
```

```latex
\mathrm{ADC1}_i = \left\lfloor \frac{w_i \gg 18}{4} \right\rfloor \land 0xFFF
```

```latex
\mathrm{ADC2}_i = \left\lfloor \frac{w_i \land 0xFFFF}{4} \right\rfloor \land 0xFFF
```

```latex
V = \frac{\mathrm{raw}}{4096}\, V_{\mathrm{ref}}
```

```latex
V_{\mathrm{mV}} = \mathrm{round}(V \times 1000) \quad \text{(CSV: adc1\_v\_x1000)}
```

---

## 5. DG1H hardware DMA buffer theory (-H)

One CSV row per ping-pong buffer completion (`rxd1` or `rxd2`).

```latex
T_{\mathrm{theory,capture}} = \frac{N \cdot 10^{6}}{R_s}\ \mu\mathrm{s}
```

```latex
t_{\mathrm{spi,theory,sum}} = N \cdot \frac{N_{\mathrm{clk}}}{f_{\mathrm{SPI}}} = 32N\ \mu\mathrm{s}
```

```latex
T_{\mathrm{theory,pwm,period}} = \frac{10^{6}}{R_s}\ \mu\mathrm{s}
```

```latex
t_{\mathrm{theory,fill}} = t_{\mathrm{spi,theory,sum}} = 32N\ \mu\mathrm{s}
```

### DG1H measured columns

```latex
t_{\mathrm{fill}} = t_{\mathrm{ready}} - usecs[n]
```

```latex
t_{\mathrm{handoff}} = usecs[n] - usecs[n-1]
```

```latex
t_{\mathrm{pingpong}} = t_{\mathrm{ready},n} - t_{\mathrm{ready},n-1}
```

```latex
t_{\mathrm{DMA,A,proxy}} = t_{\mathrm{handoff}}
```

```latex
t_{\mathrm{DMA,B,proxy}} = t_{\mathrm{fill}}
```

```latex
t_{\mathrm{DMA,C,proxy}} = t_{\mathrm{fill}}
```

```latex
\varepsilon_{\mathrm{fill,\%}} =
\left| \frac{t_{\mathrm{fill}} - t_{\mathrm{theory,fill}}}{t_{\mathrm{theory,fill}}} \right| \times 100
```

```latex
R_{\mathrm{achieved}} = \frac{N \cdot 10^{6}}{t_{\mathrm{batch}}}\ \mathrm{Hz}
```

| CSV column | Symbol | Meaning |
|------------|--------|---------|
| `usec_start` | \(usecs[n]\) | DMA timestamp at buffer start (CB writes USEC) |
| `ready_us` | \(t_{\mathrm{ready}}\) | CPU time when `states[n]` observed |
| `fill_us` | \(t_{\mathrm{fill}}\) | DMA B RX buffer fill duration |
| `handoff_us` | \(t_{\mathrm{handoff}}\) | Time between buffer starts (PWM A proxy) |
| `pingpong_us` | \(t_{\mathrm{pingpong}}\) | Time between buffer ready events |
| `dma_batch_us` | \(t_{\mathrm{batch}}\) | Wall time between buffer processing |
| `proc_us` | \(t_{\mathrm{proc}}\) | `memcpy` to publish buffer |
| `unpack_us` | \(t_{\mathrm{unpack}}\) | Batch raw → ADC extract loop |
| `volt_us` | \(t_{\mathrm{volt}}\) | Batch voltage float loop |

**Note:** DMA channels B and C run concurrently during SPI bulk transfer; `dma_b_us` and `dma_c_us` both report `fill_us` as a combined SPI-DMA window, not independent channel times.

---

## 6. End-to-end processing chain (DG1H)

```latex
T_{\mathrm{e2e}} \approx t_{\mathrm{fill}} + t_{\mathrm{proc}} + t_{\mathrm{unpack}} + t_{\mathrm{volt}} + t_{\mathrm{publish}}
```

(`t_{\mathrm{publish}}` is in `-M 3` only, not DG1H.)

---

## 9. WebSocket integration timing (DG3 / DG3W, `-M 3`)

### Measured columns

| CSV | Column | Symbol | Meaning |
|-----|--------|--------|---------|
| DG3 | `publish_us` | \(t_{\mathrm{publish}}\) | Build ADCS frame + ring write |
| DG3 | `queue_wait_us` | \(t_{\mathrm{queue}}\) | Last send: publish_done → `lws_write` start |
| DG3 | `set_to_status_us` | \(t_{\mathrm{SET \rightarrow STATUS}}\) | ADCC SET/START/STOP → STATUS sent |
| DG3W | `queue_wait_us` | \(t_{\mathrm{queue}}\) | Per-seq accurate queue wait |
| DG3W | `ws_send_us` | \(t_{\mathrm{ws,send}}\) | `lws_write` duration |
| DG3W | `client_decode_us` | \(t_{\mathrm{client,decode}}\) | Client ADCS parse (METRICS) |
| DG3W | `client_render_us` | \(t_{\mathrm{client,render}}\) | Client voltage/UI (METRICS) |
| DG3W | `client_metrics_seq` | — | ADCT seq client processed |

### Queue wait (publish → send)

```latex
t_{\mathrm{queue}} = t_{\mathrm{lws\_write,start}} - t_{\mathrm{publish,done}}
```

### SET → STATUS latency

```latex
t_{\mathrm{SET \rightarrow STATUS}} = t_{\mathrm{STATUS,sent}} - t_{\mathrm{ADCC,recv}}
```

### Full Pi WebSocket stack

```latex
T_{\mathrm{WS,Pi}} = T_{\mathrm{capture}} + t_{\mathrm{proc}} + t_{\mathrm{publish}} + t_{\mathrm{queue}} + t_{\mathrm{ws,send}}
```

### End-to-end with client (analytical)

```latex
T_{\mathrm{e2e}} \approx T_{\mathrm{WS,Pi}} + \mathrm{RTT} + t_{\mathrm{client,decode}} + t_{\mathrm{client,render}}
```

### Client METRICS frame (ADCC opcode 6)

```latex
\text{decode\_us} \rightarrow \texttt{sample\_rate},\quad
\text{render\_us} \rightarrow \texttt{sample\_count},\quad
\text{seq} \rightarrow \texttt{flags}
```

### Frame size

```latex
B_{\mathrm{frame}} = 48 + 4N\ \text{bytes}
```

Test: `adc_stream_metrics_client.html` + `-M 3 -E ws.csv`. Filter: `grep '^DG3W,' ws.csv`.

---

## 7. One-slide reference card

```latex
\begin{aligned}
f_{\mathrm{PWM}} &= 10^{6}\ \mathrm{Hz}, \quad f_{\mathrm{SPI}} = 10^{6}\ \mathrm{Hz}, \quad N_{\mathrm{clk}} = 32 \\[4pt]
R_{\mathrm{max}} &= f_{\mathrm{SPI}}/N_{\mathrm{clk}} = 31{,}250\ \mathrm{Hz} \\[4pt]
T_{\mathrm{theory}} &= 10^{6}/R_s\ \mu\mathrm{s}, \quad t_{\mathrm{spi,theory}} = 32\ \mu\mathrm{s} \\[4pt]
t_{\mathrm{period}} &= t_{\mathrm{spi}} + t_{\mathrm{pack}} + t_{\mathrm{pace}} \quad \text{(DG1)} \\[4pt]
t_{\mathrm{fill}} &= t_{\mathrm{ready}} - usecs[n] \quad \text{(DG1H)} \\[4pt]
t_{\mathrm{handoff}} &= usecs[n] - usecs[n-1] \quad \text{(DG1H, DMA A proxy)} \\[4pt]
V &= \dfrac{\mathrm{raw}}{4096}\, V_{\mathrm{ref}}, \quad V_{\mathrm{ref}} = 5.0\ \mathrm{V}
\end{aligned}
```

---

## 8. Test commands

```bash
# DG1 per-sample (polled baseline)
sudo ./rpi_adc_stream_web -W -N 100 -R 10000 -M 1 -E dg1_single.csv

# DG1 per-sample (PWM hybrid -P)
sudo ./rpi_adc_stream_web -W -N 100 -R 10000 -P -M 1 -E dg1_pwm.csv

# DG1H buffer events (hardware DMA -H)
sudo ./rpi_adc_stream_web -W -N 2000 -R 20000 -H -M 1 -E dg1h_hw.csv
```

Filter CSV: `grep '^DG1,' file.csv` for per-sample; `grep '^DG1H,' file.csv` for buffer events.

```bash
# WebSocket integration (DG3 + DG3W rows)
sudo ./rpi_adc_stream_web -W -N 2000 -R 20000 -M 3 -E ws_integration.csv
# Browser: open adc_stream_metrics_client.html, connect, optional SET
grep '^DG3,' ws_integration.csv
grep '^DG3W,' ws_integration.csv
```
