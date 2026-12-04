/*
 * -M 1 data gathering: records are kept in RAM during capture and written as
 * CSV afterwards, so file output does not disturb the timings being measured.
 * Both logs are rings: the most recent DG1_SAMPLE_CAP samples are kept.
 */
#ifndef DG1_LOG_H
#define DG1_LOG_H

#include <stdint.h>
#include <stdio.h>

#define DG1_SAMPLE_CAP  900000u     /* 4.5 s at 200 kHz; keeps the CSV within Excel's row limit */
#define DG1_BATCH_CAP    65536u

#define DG1_CAP_HW_DMA      3u      /* capture_mode with no per-sample CPU timestamps */
#define DG1_CAP_PWM_HYBRID  2u      /* wait comes before SPI (other polled modes: after) */

typedef struct {
    uint32_t capture_mode;          /* 0=single 1=paced 2=pwm_hybrid 3=hw_dma */
    uint32_t buffer_idx;
    uint32_t nsamp;
    uint32_t requested_rate_hz;
    uint32_t applied_rate_hz;
    uint32_t spi_hz;
    uint32_t adc_shift;
    uint32_t fill_start_us;         /* -H: DMA timestamp; polled: batch start */
    uint32_t ready_us;              /* capture complete as seen by the CPU */
    uint32_t done_us;               /* frame published (or copied, if nothing is published) */
    uint32_t proc_us;               /* copy / byte swap */
    uint32_t publish_us;            /* ADCS frame build + ring write */
    uint32_t overrun;               /* 1 = buffer dropped, no samples stored */
} Dg1Batch;

/* Per-sample CPU timings of the polled paths. Pass NULL for -H. */
typedef struct {
    const uint32_t *start_us;       /* iteration start */
    const uint32_t *spi_us;
    const uint32_t *pack_us;
    const uint32_t *wait_us;
} Dg1Timing;

int  dg1_log_init(uint32_t sample_cap, uint32_t batch_cap);   /* 1 = ok */
void dg1_log_restart(void);         /* capture (re)started: next batch has no predecessor */
void dg1_log_add(const Dg1Batch *b, const uint32_t *raw, const Dg1Timing *t);
/* Writes DG1H rows then DG1 rows. Returns the number of batches written. */
uint32_t dg1_log_write(FILE *fp, uint32_t (*now_us)(void), double vref);

#endif
