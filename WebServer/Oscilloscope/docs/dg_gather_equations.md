> Note: the blocks below that write `f_SPI/32` give the **ceiling**, not the working maximum. The working maximum in v0.67 is `PWM(1/(32 T_bit + 985 ns))`, 266.7 kHz at 12.5 MHz.

# Data Gather Mode 1 (-M 1) — Equations for PowerPoint

Copy each LaTeX block into **Insert → Equation** (Alt+=) in Microsoft PowerPoint.

Reference: `rpi_adc_stream_web.c` v**0.67**, record types **DG1**, **DG4** (`-P`, `-M 4`), **DG4H** (`-H`, `-M 4`), **DG1H** (`-H`), **DG2/DG3** (DG2/DG3 include `-H` dma_a/b/c on batch rows).

**High-rate `-H` target:** `f_SPI = 12.5` MHz, `R_s = 200` kHz (`-K 12500000 -H -R 200000`). Working `R_max` at 12.5 MHz is **266.7 kHz** (`1e9/(32 T_bit + 985 ns)`, PWM `4e6/15`). `390625` Hz is f_SPI/32, the SPI-bits-only **ceiling**, not a sustained rate.

---

## 1. System constants

```latex
f_{\mathrm{PWM}} = 1 \times 10^{6}\ \mathrm{Hz}\ \text{(auto-doubled to } 2 \times 10^{6}\ \text{ when the range would be below 16)}
```

```latex
f_{\mathrm{SPI}} = 1 \times 10^{6}\ \mathrm{Hz}\ \text{(default CLI; use } 12.5 \times 10^{6}\ \text{ for 200 kHz target)}
```

```latex
N_{\mathrm{clk}} = 32
```

```latex
V_{\mathrm{ref}} = 5.0\ \mathrm{V}
```

```latex
R_{\mathrm{max}} = \mathrm{PWM}\bigl(1/(32 T_{\mathrm{bit}} + 985\,\mathrm{ns})\bigr)
\quad\text{(e.g. } 12.5\ \mathrm{MHz} \Rightarrow 266{,}667\ \mathrm{Hz}\text{; } f_{\mathrm{SPI}}/32 = 390{,}625\ \mathrm{Hz}\text{ is ceiling only; target } 200\ \mathrm{kHz}\text{)}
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

## 3. -M 1 (DG1 per sample, DG1H per buffer)

Records are kept in RAM while capturing and the CSV is written when the server stops (Ctrl+C or SIGTERM), so file output does not disturb the timings. Only the most recent 900,000 samples (4.5 s at 200 kHz) are kept. `kill -9`, a closed SSH session or a power cut loses the log. All DG1H rows come first, then all DG1 rows. An empty field means "not measured". Timer resolution is 1 µs.

### 3.1 DG1 columns

```latex
t_{\mathrm{latency},i} = t_{\mathrm{done}} - t_{\mathrm{sample},i}
```

\(t_{\mathrm{done}}\) is taken after the frame is published on the Pi. WebSocket send, network and browser time are **not** included (see -M 3).

| CSV column | -H (`capture_mode=3`) | Polled / -D / -P (0, 1, 2) |
|------------|------------------------|----------------------------|
| `time_source` | `scheduled` | `measured` |
| `sample_time_us` | `fill_start_us` + (idx+1)·10⁶/R, not a CPU timestamp | end of the sample's SPI transfer |
| `spi_us`, `pack_us`, `wait_us` | empty (DMA, no CPU per sample) | measured; `wait_us` is before SPI for -P, after it otherwise |
| `period_us` | empty | start of this sample to start of the next (empty for the last) |
| `exec_ns` | (proc + publish) / N | spi + pack + (proc + publish) / N |
| `latency_us` | derived from the scheduled time, uncertainty about one sample period | measured |

`exec_ns` is the CPU time attributed to one sample. The batch share is an average, so it is the same for every sample of a batch.

### 3.2 DG1H columns

One row per DMA buffer (-H) or per polled batch.

```latex
T_{\mathrm{theory,fill}} = T_{\mathrm{theory,handoff}} = \frac{N \cdot 10^{6}}{R_s}\ \mu\mathrm{s}
\qquad
t_{\mathrm{spi,theory,sum}} = \frac{32 N \cdot 10^{6}}{f_{\mathrm{SPI}}}\ \mu\mathrm{s}\ \text{(bus busy time only)}
```

```latex
t_{\mathrm{fill}} = t_{\mathrm{ready}} - t_{\mathrm{fill,start}}
\qquad
t_{\mathrm{handoff}} = t_{\mathrm{fill,start},n} - t_{\mathrm{fill,start},n-1}
\qquad
t_{\mathrm{pingpong}} = t_{\mathrm{ready},n} - t_{\mathrm{ready},n-1}
```

| CSV column | Meaning |
|------------|---------|
| `overrun_flag` | 1 = overrun: only `proc_us` is timed, the timing columns derived from this buffer are empty and it has no DG1 rows. With -H one overrun discards **at least two** buffers (both ping-pong halves), more if the CPU stalled longer, so 2 × overruns is only a lower bound; take the real loss from the gap in `fill_start_us` between the good rows around it. `handoff_us` and `pingpong_us` are also empty on the next row |
| `first_after_start` | 1 = first buffer after capture (re)started; exclude it from statistics |
| `fill_start_us` | -H: DMA timestamp; polled: batch start |
| `fill_us` | includes the CPU's delay in noticing the finished buffer |
| `handoff_us`, `achieved_rate_hz`, `measured_batch_fps_x1000` | from consecutive `fill_start_us` values; the best rate check for -H. For polled modes they include publish and loop time between batches |
| `proc_us` | -H: copy + byte swap; -D / -P: memcpy; single: 0 |
| `publish_us` | build the ADCS frame and write it to the ring |
| `exec_us`, `exec_ns_per_sample` | proc + publish, and that divided by N |
| `latency_first_us`, `latency_mean_us`, `latency_last_us` | oldest, mean and newest sample age at publish |
| `offline_unpack_us`, `offline_volt_us` | decode / voltage loops timed while writing the CSV (build has no -O). A benchmark, **not** part of the live pipeline |

For polled modes `theory_fill_us` assumes the requested rate is reached; large errors there mean the CPU loop cannot pace that fast.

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

## 5. DG4 PWM hybrid DMA pace + polled SPI (`-P`, `-M 4`)

One CSV row **per sample** while `-P` is active.  
**Not** the `-H` hardware SPI-DMA path — only **DMA channel A** paces samples; SPI is **polled**.

Gather:

```bash
sudo ./rpi_adc_stream_web -W -P -N 2000 -R 20000 -M 4 -E dg4_pwm.csv
```

Filter: `grep '^DG4,' dg4_pwm.csv`

### 5.1 Architecture: DMA-A ping-pong vs sample buffer

**DMA channel A (BCM2835 chan 7)** runs a **4 control-block ping-pong loop**:

```latex
\text{CB0: PWM\_FIF1} \leftarrow pwm\_val
\;\rightarrow\;
\text{CB1: } pace\_flag \leftarrow 1
\;\rightarrow\;
\text{CB2: PWM\_FIF1} \leftarrow pwm\_val
\;\rightarrow\;
\text{CB3: } pace\_flag \leftarrow 0
\;\rightarrow\; \text{loop CB0}
```

```latex
\text{CPU: spin until } pace\_flag \text{ toggles, then } \texttt{adc\_get\_dual\_sample()} \text{ (polled SPI)}
```

```latex
\text{Sample buffer: } rxd1[i] \leftarrow \text{packed raw word (linear, not } rxd1/rxd2 \text{ swap)}
```

```latex
\text{DMA B / DMA C: unused on } -P \quad (\texttt{actual\_dma\_b\_us} = \texttt{actual\_dma\_c\_us} = 0)
```

PWM range (iosoft mark-space):

```latex
\text{pwm\_range} = \frac{2 f_{\mathrm{PWM}}}{R_s}
```

### 5.2 Theoretical timing (computed)

```latex
R_{\mathrm{theory}} = R_{\mathrm{applied}} = R_s
```

```latex
T_{\mathrm{theory}} = \frac{10^{6}}{R_s}\ \mu\mathrm{s}
```

```latex
t_{\mathrm{spi,theory}} = \frac{N_{\mathrm{clk}}}{f_{\mathrm{SPI}}} \times 10^{6}
= \frac{32}{f_{\mathrm{SPI}}} \times 10^{6}\ \mu\mathrm{s}
```

```latex
t_{\mathrm{pace,theory}} = \max\!\left(0,\ T_{\mathrm{theory}} - t_{\mathrm{spi,theory}} - t_{\mathrm{pack}}\right)
\approx \max\!\left(0,\ T_{\mathrm{theory}} - t_{\mathrm{spi,theory}}\right)
```

```latex
t_{\mathrm{theory,DMA,A}} = t_{\mathrm{pace,theory}}
```

```latex
t_{\mathrm{theory,pingpong}} = T_{\mathrm{theory}}
\quad \text{(ideal iteration period)}
```

```latex
t_{\mathrm{period}} = t_{\mathrm{pace}} + t_{\mathrm{spi}} + t_{\mathrm{pack}}
```

### 5.3 Measured execution times (DG4)

```latex
t_{\mathrm{pace}} = t_{\mathrm{wait,flag}} - t_{\mathrm{spin,start}}
\quad \text{(\texttt{adc\_pwm\_hybrid\_wait\_tick})}
```

```latex
t_{\mathrm{spi}} = t_{\mathrm{spi,end}} - t_{\mathrm{spi,start}}
\quad \text{(\texttt{adc\_get\_dual\_sample})}
```

```latex
t_{\mathrm{pack}} = t_{\mathrm{pack,end}} - t_{\mathrm{pack,start}}
```

```latex
t_{\mathrm{period}} = t_{\mathrm{iter},i} - t_{\mathrm{iter},i-1}
\quad \text{(wall between iteration starts, } i \ge 1 \text{)}
```

```latex
t_{\mathrm{pingpong}} = t_{\mathrm{period}}
\quad \text{(CPU-visible DMA pace period)}
```

```latex
t_{\mathrm{DMA,A,exec}} = t_{\mathrm{pace}}
```

```latex
R_{\mathrm{period},i} = \frac{10^{6}}{t_{\mathrm{period},i}}\ \mathrm{Hz}
```

### 5.4 Error percentages (actual vs theory)

```latex
\varepsilon_{R} =
\left| \frac{R_{\mathrm{period},i} - R_{\mathrm{theory}}}{R_{\mathrm{theory}}} \right| \times 100
```

```latex
\varepsilon_{\mathrm{pace}} =
\left| \frac{t_{\mathrm{pace}} - t_{\mathrm{pace,theory}}}{t_{\mathrm{pace,theory}}} \right| \times 100
```

```latex
\varepsilon_{\mathrm{spi}} =
\left| \frac{t_{\mathrm{spi}} - t_{\mathrm{spi,theory}}}{t_{\mathrm{spi,theory}}} \right| \times 100
```

```latex
\varepsilon_{T} =
\left| \frac{t_{\mathrm{period}} - T_{\mathrm{theory}}}{T_{\mathrm{theory}}} \right| \times 100
```

```latex
\varepsilon_{\mathrm{pingpong}} =
\left| \frac{t_{\mathrm{pingpong}} - t_{\mathrm{theory,pingpong}}}{t_{\mathrm{theory,pingpong}}} \right| \times 100
```

```latex
\varepsilon_{\mathrm{DMA,A}} =
\left| \frac{t_{\mathrm{DMA,A,exec}} - t_{\mathrm{theory,DMA,A}}}{t_{\mathrm{theory,DMA,A}}} \right| \times 100
```

### 5.5 DG4 CSV column map

| CSV column | Symbol | Measured? | Meaning |
|------------|--------|-----------|---------|
| `actual_pace_us` | \(t_{\mathrm{pace}}\) | yes | CPU wait for `pace_flag` toggle (DMA A) |
| `theory_pace_us` | \(t_{\mathrm{pace,theory}}\) | computed | \(T_{\mathrm{theory}} - t_{\mathrm{spi,theory}}\) |
| `actual_spi_us` | \(t_{\mathrm{spi}}\) | yes | Polled dual-ADC SPI |
| `actual_dma_a_us` | \(t_{\mathrm{DMA,A,exec}}\) | yes | = `actual_pace_us` |
| `actual_dma_b_us` | — | — | 0 (SPI not on DMA B) |
| `actual_dma_c_us` | — | — | 0 (SPI not on DMA C) |
| `actual_pingpong_us` | \(t_{\mathrm{pingpong}}\) | yes | Wall iteration period |
| `actual_period_us` | \(t_{\mathrm{period}}\) | yes | Same as pingpong when wall timing used |
| `pace_flag` | — | yes | `pace_flag` after wait (0 or 1) |
| `actual_rate_from_period_hz` | \(R_{\mathrm{period},i}\) | derived | \(10^6 / t_{\mathrm{period}}\) |

Example at \(R_s = 20{,}000\,\mathrm{Hz}\), \(f_{\mathrm{SPI}} = 1\,\mathrm{MHz}\):

```latex
T_{\mathrm{theory}} = 50\,\mu\mathrm{s},\quad
t_{\mathrm{spi,theory}} = 32\,\mu\mathrm{s},\quad
t_{\mathrm{pace,theory}} \approx 18\,\mu\mathrm{s}
```

---

## 5.6 DG4H hardware SPI-DMA per-sample (`-H`, `-M 4`)

One CSV row **per sample** after a ping-pong buffer completes on the **`-H`** path (LABSoft 3-DMA).  
DMA channel B snapshots **`fill_start_us`** via a **USEC** control block immediately before each RX block.

Gather (WebSocket or offline block):

```bash
sudo ./rpi_adc_stream_web -W -H -N 100 -R 10000 -M 4 -E dg4h_ws.csv
sudo ./rpi_adc_stream_web -H -N 100 -R 10000 -M 4 -E dg4h_offline.csv
```

Filter: `grep '^DG4H,' dg4h.csv`

### Sample-accurate schedule

```latex
t_{\mathrm{fill,start}} = usecs[n] \quad \text{(DMA USEC CB before RX block)}
```

```latex
t_{\mathrm{sample,sched},i} = t_{\mathrm{fill,start}} + i \cdot T_{\mathrm{theory}}
```

### Per-sample SPI proxy (bulk DMA has no per-word CPU timestamps)

```latex
t_{\mathrm{spi,amort}} = \min\!\left(t_{\mathrm{spi,theory}},\ \frac{t_{\mathrm{fill}}}{N}\right)
```

```latex
t_{\mathrm{fill}} = t_{\mathrm{ready}} - t_{\mathrm{fill,start}}
```

```latex
\texttt{actual\_spi\_us} = t_{\mathrm{spi,theory}}, \quad
\texttt{amort\_spi\_us} = t_{\mathrm{spi,amort}}
```

---

## 6. DG1H hardware DMA buffer (-H)

See section 3.2.

---

### Measured UI frame rate (v0.56+)

One oscilloscope **frame** = one batch of \(N\) samples. CSV stores fixed-point fps as **`measured_batch_fps_x1000`** (divide by 1000 for frames/s):

```latex
f_{\mathrm{frame,measured}} = \frac{10^{6}}{t_{\mathrm{batch}}}\ \mathrm{fps}
\quad\Leftrightarrow\quad
\texttt{measured\_batch\_fps\_x1000} = \frac{10^{9}}{t_{\mathrm{batch}}}
```

Same value as \(R_{\mathrm{achieved}} / N\). Present on **DG1H**, **DG2**, **DG3**, **DG4**, **DG4H**.

**DG3W** adds **`measured_ws_delivery_fps_x1000`**: wall time between consecutive WebSocket send completions (`lws_write` done → next), i.e. server delivery rate not client render rate.

| CSV | Column | Meaning |
|-----|--------|---------|
| DG4/DG4H | `measured_batch_fps_x1000` | Batch capture fps (repeated on each sample row) |
| DG1H/DG2/DG3 | `measured_batch_fps_x1000` | Batch capture fps from `capture_us` / inter-buffer wall |
| DG3W | `measured_ws_delivery_fps_x1000` | WebSocket frame delivery fps (0 on first row) |

Theory target: `applied_rate_hz / sample_count` fps (not logged; compare manually).

## 7. End-to-end processing chain (DG1H)

```latex
T_{\mathrm{Pi},i} = t_{\mathrm{latency},i}\quad\text{(sample acquired} \rightarrow \text{frame published)}
```

Add the -M 3 queue wait, WebSocket send, RTT and client times for the full path.

---

## 9. WebSocket integration timing (DG3 / DG3W, `-M 3`)

**Offline `-H` block capture:** DG2/DG3 batch rows still emit with `capture_us` / `process_us`, **dma_a/b/c_us** (handoff / fill proxies), and `fill_start_us`; WebSocket columns (`publish_us`, `queue_wait_us`, DG3W client metrics) are zero without `-W`.

### DG2/DG3 hardware DMA columns (`-H`, v0.55+)

Buffer timing proxies (one row per batch, not per sample):

```latex
t_{\mathrm{fill}} = t_{\mathrm{ready}} - t_{\mathrm{fill,start}}
```

```latex
t_{\mathrm{handoff}} = usecs[n] - usecs[n-1]
```

```latex
t_{\mathrm{DMA,A,proxy}} = t_{\mathrm{handoff}}, \quad
t_{\mathrm{DMA,B,proxy}} = t_{\mathrm{DMA,C,proxy}} = t_{\mathrm{fill}}
```

```latex
t_{\mathrm{theory,DMA,A}} = t_{\mathrm{theory,DMA,B}} = t_{\mathrm{theory,DMA,C}} = \frac{N \cdot 10^{6}}{R_s}\ \mu\mathrm{s}
```

Non-`-H` captures: these columns are zero.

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
| DG3W | `client_draw_us` | \(t_{\mathrm{client,draw}}\) | WebGL draw call, `wglp.update()` (v0.72+, last column) |

**Client columns are not about the frame on their row.** A browser report arrives after the frame it timed was drawn. Each report is written once, on the next DG3W row, and `client_metrics_seq` names the frame it timed; on all other rows the four client columns are **empty**. The page sends at most one report per displayed frame (about 60 per second).

- `client_render_us` covers updating the trace data, not the WebGL draw call. From v0.72 the page also times the draw call, `client_draw_us`: the CPU time of `wglp.update()`, which hands the draw to the GPU but does not wait for it. Open the page with `?drawsync=1` to add `gl.finish()`, so the time runs until the GPU has finished; this slows drawing, so use it only for a separate measurement run. Older pages leave the column empty.
- Browser timers are coarse (often 0.1 ms), so small values are quantized.
- Use **one** client while gathering: reports from several pages are not told apart.
- Set Trigger to **None** or **Auto**. In Normal or Single, `client_metrics_seq` can name a later frame than the one timed.
- At small N both threads write rows thousands of times a second. Writing the CSV to RAM (`-E /dev/shm/name.csv`, copy it off afterwards) keeps SD card delays out of the capture.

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

With the draw time (v0.72+): \(T_{\mathrm{e2e,draw}} = T_{\mathrm{e2e}} + t_{\mathrm{client,draw}}\).

### Client METRICS frame (ADCC opcode 6)

```latex
\text{decode\_us} \rightarrow \texttt{sample\_rate},\quad
\text{render\_us} \rightarrow \texttt{sample\_count},\quad
\text{seq} \rightarrow \texttt{flags}
```

From v0.72 the page sets bit 31 of `sample_rate` and packs two times into it: bits 0–15 decode µs, bits 16–30 draw µs (each clamped). The server reads the old layout when bit 31 is clear.

### Frame size

```latex
B_{\mathrm{frame}} = 48 + 4N\ \text{bytes}
```

Test: `adc_stream_metrics_client.html` + `-M 3 -E ws.csv`. Filter: `grep '^DG3W,' ws.csv`.

---

## 7. One-slide reference card

```latex
\begin{aligned}
f_{\mathrm{PWM}} &= 10^{6}\ \mathrm{Hz}, \quad N_{\mathrm{clk}} = 32 \\[4pt]
R_{\mathrm{max}} &= \mathrm{PWM}\bigl(1/(32\,T_{\mathrm{bit}} + 985\,\mathrm{ns})\bigr) \\[4pt]
T_{\mathrm{theory}} &= 10^{6}/R_s\ \mu\mathrm{s} \\[4pt]
t_{\mathrm{period}} &= t_{\mathrm{pace}} + t_{\mathrm{spi}} + t_{\mathrm{pack}} \quad \text{(DG1/DG4)} \\[4pt]
t_{\mathrm{DMA,A}} &= t_{\mathrm{pace}} \quad \text{(DG4, } -P \text{)} \\[4pt]
t_{\mathrm{pingpong}} &= t_{\mathrm{iter},i} - t_{\mathrm{iter},i-1} \quad \text{(DG4)} \\[4pt]
t_{\mathrm{fill}} &= t_{\mathrm{ready}} - usecs[n] \quad \text{(DG1H, } -H \text{)} \\[4pt]
V &= \dfrac{\mathrm{raw}}{4096}\, V_{\mathrm{ref}}
\end{aligned}
```

---

## 8. Test commands

```bash
# DG1 per-sample (polled baseline)
sudo ./rpi_adc_stream_web -W -N 100 -R 10000 -M 1 -E dg1_single.csv

# DG1 per-sample (PWM hybrid -P) — general timing
sudo ./rpi_adc_stream_web -W -N 100 -R 10000 -P -M 1 -E dg1_pwm.csv

# DG4 per-sample (-P only): DMA-A pace ping-pong + polled SPI breakdown
sudo ./rpi_adc_stream_web -W -N 2000 -R 20000 -P -M 4 -E dg4_pwm.csv

# DG4H per-sample (-H only): hardware SPI-DMA + USEC fill_start
sudo ./rpi_adc_stream_web -H -N 100 -R 10000 -M 4 -E dg4h.csv

# DG1H buffer events (hardware DMA -H)
sudo ./rpi_adc_stream_web -W -N 2000 -R 20000 -H -M 1 -E dg1h_hw.csv

# Offline batch latency (-H, no -W)
sudo ./rpi_adc_stream_web -H -N 100 -R 10000 -M 2 -E dg2_offline.csv
```

Filter CSV: `grep '^DG1,' file.csv` | `grep '^DG4,' file.csv` | `grep '^DG4H,' file.csv` | `grep '^DG1H,' file.csv`

```bash
# WebSocket integration (DG3 + DG3W rows)
sudo ./rpi_adc_stream_web -W -N 2000 -R 20000 -M 3 -E ws_integration.csv
# Browser: open adc_stream_metrics_client.html, connect, optional SET
grep '^DG3,' ws_integration.csv
grep '^DG3W,' ws_integration.csv
```
