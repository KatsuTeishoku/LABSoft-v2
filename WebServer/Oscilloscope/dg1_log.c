/* -M 1 RAM log and CSV writer. Column meanings: docs/dg_gather_equations.md */
#include <stdlib.h>
#include <string.h>

#include "dg1_log.h"

#define SPI_CLKS_PER_SAMPLE 32.0

typedef struct {
    Dg1Batch b;
    uint64_t pos;                   /* running sample number of the first stored sample */
    uint32_t seq;
    uint32_t handoff_us;            /* 0 = not available */
    uint32_t pingpong_us;           /* 0 = not available */
    uint32_t first;                 /* first batch after a (re)start */
} Batch;

typedef struct {
    uint32_t raw, start_us, spi_us, pack_us, wait_us;
} Sample;

static Batch *batches;
static Sample *samples;
static uint32_t scap, bcap;
static uint64_t sample_total;
static uint32_t batch_total;
static uint32_t last_fill_start, last_ready;
static int have_last;
static int last_overrun;            /* an overrun's timestamp is no reference for the next batch */
static volatile int frozen;         /* set while writing: capture may still be running */

int dg1_log_init(uint32_t sample_cap, uint32_t batch_cap)
{
    free(samples);
    free(batches);
    samples = malloc((size_t)sample_cap * sizeof(*samples));
    batches = malloc((size_t)batch_cap * sizeof(*batches));
    if (!samples || !batches || !sample_cap || !batch_cap)
        return(0);
    /* touch every page now, not during capture */
    memset(samples, 0, (size_t)sample_cap * sizeof(*samples));
    memset(batches, 0, (size_t)batch_cap * sizeof(*batches));
    scap = sample_cap;
    bcap = batch_cap;
    sample_total = 0;
    batch_total = 0;
    have_last = 0;
    last_overrun = 0;
    frozen = 0;
    return(1);
}

void dg1_log_restart(void)
{
    have_last = 0;
    last_overrun = 0;
}

void dg1_log_add(const Dg1Batch *b, const uint32_t *raw, const Dg1Timing *t)
{
    Batch *r;
    uint32_t i, n;

    if (!scap || frozen || !b || b->nsamp == 0 || b->nsamp > scap)
        return;

    r = &batches[batch_total % bcap];
    r->b = *b;
    r->seq = batch_total + 1;
    r->pos = sample_total;
    r->first = !have_last;
    r->handoff_us = (have_last && !b->overrun && !last_overrun) ?
        b->fill_start_us - last_fill_start : 0;
    r->pingpong_us = (have_last && !b->overrun && !last_overrun) ?
        b->ready_us - last_ready : 0;
    last_fill_start = b->fill_start_us;
    last_ready = b->ready_us;
    last_overrun = (b->overrun != 0);
    have_last = 1;

    n = (b->overrun || !raw) ? 0 : b->nsamp;
    for (i = 0; i < n; i++)
    {
        Sample *s = &samples[(sample_total + i) % scap];

        s->raw = raw[i];
        s->start_us = t ? t->start_us[i] : 0;
        s->spi_us = t ? t->spi_us[i] : 0;
        s->pack_us = t ? t->pack_us[i] : 0;
        s->wait_us = t ? t->wait_us[i] : 0;
    }
    sample_total += n;
    batch_total++;
}

static const Sample *sample_at(const Batch *r, uint32_t i)
{
    return(&samples[(r->pos + i) % scap]);
}

static int still_stored(const Batch *r)
{
    return(sample_total - r->pos <= scap);
}

static double pct_err(double actual, double theory)
{
    double d = actual - theory;

    if (theory <= 0.0)
        return(0.0);
    return((d < 0 ? -d : d) * 100.0 / theory);
}

/* Time sample i was acquired, in us after fill_start_us. */
static double sample_offset_us(const Batch *r, uint32_t i)
{
    const Sample *s;
    uint32_t end;

    if (r->b.capture_mode == DG1_CAP_HW_DMA)
        return((double)(i + 1) * 1e6 / r->b.applied_rate_hz);     /* PWM schedule */

    s = sample_at(r, i);
    end = s->start_us + s->spi_us;
    if (r->b.capture_mode == DG1_CAP_PWM_HYBRID)
        end += s->wait_us;
    return((double)(uint32_t)(end - r->b.fill_start_us));
}

static void write_dg1h_row(FILE *fp, const Batch *r, uint32_t (*now_us)(void), double vref)
{
    const Dg1Batch *b = &r->b;
    double theory_fill = (double)b->nsamp * 1e6 / b->applied_rate_hz;
    double theory_spi = b->spi_hz ? (double)b->nsamp * SPI_CLKS_PER_SAMPLE * 1e6 / b->spi_hz : 0.0;
    uint32_t fill_us = b->ready_us - b->fill_start_us;
    uint32_t exec_us = b->proc_us + b->publish_us;
    uint32_t i, t0, t1, t2;
    volatile uint32_t isink = 0;
    volatile double vsink = 0.0;

    fprintf(fp, "DG1H,%u,%u,%u,%u,%u,%u,%u,%u,%u,",
            r->seq, b->capture_mode, b->buffer_idx, b->nsamp,
            b->requested_rate_hz, b->applied_rate_hz,
            b->overrun, r->first, b->fill_start_us);

    /* On an overrun the DMA may already be refilling this buffer, so its start time can be
     * later than ready_us: fill_us would be wrong (even negative). */
    if (b->overrun)
        fprintf(fp, ",%.3f,,%.3f,", theory_fill, theory_spi);
    else
        fprintf(fp, "%u,%.3f,%.2f,%.3f,", fill_us, theory_fill,
                pct_err(fill_us, theory_fill), theory_spi);

    if (r->handoff_us)
        fprintf(fp, "%u,%.3f,%.2f,%.1f,%.0f,", r->handoff_us, theory_fill,
                pct_err(r->handoff_us, theory_fill),
                (double)b->nsamp * 1e6 / r->handoff_us, 1e9 / r->handoff_us);
    else
        fprintf(fp, ",%.3f,,,,", theory_fill);

    if (r->pingpong_us)
        fprintf(fp, "%u,", r->pingpong_us);
    else
        fprintf(fp, ",");

    if (b->overrun)
    {
        /* Only the copy ran: nothing was published, so there is no execution time or latency. */
        fprintf(fp, "%u,,,,,,,,\n", b->proc_us);
        return;
    }

    fprintf(fp, "%u,%u,%u,%.1f,", b->proc_us, b->publish_us, exec_us,
            (double)exec_us * 1000.0 / b->nsamp);

    {
        double done = (double)(uint32_t)(b->done_us - b->fill_start_us);
        double first = done - sample_offset_us(r, 0);
        double last = done - sample_offset_us(r, b->nsamp - 1);
        double sum = 0.0;

        for (i = 0; i < b->nsamp; i++)
            sum += done - sample_offset_us(r, i);
        fprintf(fp, "%.1f,%.1f,%.1f,", first, sum / b->nsamp, last);
    }

    /* Benchmarked now, on the stored words; not part of the live pipeline. */
    t0 = now_us();
    for (i = 0; i < b->nsamp; i++)
    {
        uint32_t w = sample_at(r, i)->raw;

        isink += (((w >> 16) >> b->adc_shift) & 0x0FFFu) + ((w >> b->adc_shift) & 0x0FFFu);
    }
    t1 = now_us();
    for (i = 0; i < b->nsamp; i++)
    {
        uint32_t w = sample_at(r, i)->raw;

        vsink += (double)(((w >> 16) >> b->adc_shift) & 0x0FFFu) * vref / 4096.0;
        vsink += (double)((w >> b->adc_shift) & 0x0FFFu) * vref / 4096.0;
    }
    t2 = now_us();
    fprintf(fp, "%u,%u\n", t1 - t0, t2 - t1);
}

static void write_dg1_rows(FILE *fp, const Batch *r, double vref)
{
    const Dg1Batch *b = &r->b;
    int hw = (b->capture_mode == DG1_CAP_HW_DMA);
    double share_ns = (double)(b->proc_us + b->publish_us) * 1000.0 / b->nsamp;
    double done = (double)(uint32_t)(b->done_us - b->fill_start_us);
    uint32_t i;

    if (b->overrun)
        return;

    for (i = 0; i < b->nsamp; i++)
    {
        const Sample *s = sample_at(r, i);
        uint32_t adc1 = ((s->raw >> 16) >> b->adc_shift) & 0x0FFFu;
        uint32_t adc2 = (s->raw >> b->adc_shift) & 0x0FFFu;
        double offset = sample_offset_us(r, i);

        fprintf(fp, "DG1,%u,%u,%u,%u,%u,%s,%.3f,", r->seq, b->capture_mode, i,
                b->nsamp, b->applied_rate_hz, hw ? "scheduled" : "measured",
                (double)b->fill_start_us + offset);
        if (hw)
            fprintf(fp, ",,,,%.1f,", share_ns);
        else
        {
            fprintf(fp, "%u,%u,%u,", s->spi_us, s->pack_us, s->wait_us);
            if (i + 1 < b->nsamp)
                fprintf(fp, "%u", sample_at(r, i + 1)->start_us - s->start_us);
            fprintf(fp, ",%.1f,", (double)(s->spi_us + s->pack_us) * 1000.0 + share_ns);
        }
        fprintf(fp, "%.1f,%u,%u,%u,%u\n", done - offset, adc1, adc2,
                (uint32_t)(adc1 * vref / 4096.0 * 1000.0 + 0.5),
                (uint32_t)(adc2 * vref / 4096.0 * 1000.0 + 0.5));
    }
}

uint32_t dg1_log_write(FILE *fp, uint32_t (*now_us)(void), double vref)
{
    uint32_t end, start, k;

    if (!scap || !fp || !batch_total)
        return(0);
    frozen = 1;
    end = batch_total;
    start = (end > bcap) ? end - bcap : 0;
    while (start < end && !still_stored(&batches[start % bcap]))
        start++;

    fprintf(fp, "# -M 1: DG1H = one row per DMA buffer / polled batch; DG1 = one row per sample.\n");
    fprintf(fp, "# Most recent batches only (%u sample log). Empty field = not measured.\n", scap);
    fprintf(fp, "# time_source=scheduled (-H): sample time = fill_start + (idx+1)/rate, not a CPU timestamp.\n");
    fprintf(fp, "# latency_us ends when the frame is published on the Pi (no WebSocket send, network or browser).\n");
    fprintf(fp,
            "record_type,batch_seq,capture_mode,buffer_idx,sample_count,"
            "requested_rate_hz,applied_rate_hz,overrun_flag,first_after_start,"
            "fill_start_us,fill_us,theory_fill_us,fill_err_pct,theory_spi_sum_us,"
            "handoff_us,theory_handoff_us,handoff_err_pct,achieved_rate_hz,"
            "measured_batch_fps_x1000,pingpong_us,"
            "proc_us,publish_us,exec_us,exec_ns_per_sample,"
            "latency_first_us,latency_mean_us,latency_last_us,"
            "offline_unpack_us,offline_volt_us\n");
    for (k = start; k < end; k++)
        write_dg1h_row(fp, &batches[k % bcap], now_us, vref);

    fprintf(fp,
            "record_type,batch_seq,capture_mode,sample_idx,sample_count,applied_rate_hz,"
            "time_source,sample_time_us,spi_us,pack_us,wait_us,period_us,"
            "exec_ns,latency_us,adc1_raw,adc2_raw,adc1_v_x1000,adc2_v_x1000\n");
    for (k = start; k < end; k++)
        write_dg1_rows(fp, &batches[k % bcap], vref);

    fflush(fp);
    return(end - start);
}
