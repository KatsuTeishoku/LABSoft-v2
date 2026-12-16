// rpi_fg_web: function generator WebSocket server for the Raspberry Pi.
//
// Same shape as the oscilloscope server (rpi_adc_stream_web): one C program, libwebsockets,
// no Go. It drives the AD9833 itself and speaks the JSON the Function Generator page sends.
//
//   ws://<pi>:8081/ws
//
//   {"cmd":"fg.getState","channel":0}
//   {"cmd":"fg.run","channel":0}
//   {"cmd":"fg.stop","channel":0}
//   {"cmd":"fg.setFrequency","channel":0,"frequency":1000}
//   {"cmd":"fg.setPeriod","channel":0,"period":0.001}
//   {"cmd":"fg.setWaveType","channel":0,"waveType":"sine"}
//   {"cmd":"fg.setPhase","channel":0,"phase":90}
//
// Build with -DFG_PARSE_TEST (and -DFG_SIM) to check the JSON handling on a PC.

#include "ad9833.h"

#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define FG_CHANNELS 1
#define FG_RX_MAX   2048
#define FG_MSG_MAX  512

static const char *skip_ws(const char *s)
{
    while (*s == ' ' || *s == '\t' || *s == '\n' || *s == '\r')
        s++;
    return s;
}

/* Points *val at the first character after "key":  Returns 0 when the key exists. */
static int json_find_key(const char *json, const char *key, const char **val)
{
    char pat[64];
    const char *p = json;
    size_t n;

    snprintf(pat, sizeof pat, "\"%s\"", key);
    n = strlen(pat);
    while ((p = strstr(p, pat)) != NULL) {
        const char *after = skip_ws(p + n);
        if (*after == ':') {
            *val = skip_ws(after + 1);
            return 0;
        }
        p += n;
    }
    return -1;
}

static int json_string(const char *json, const char *key, char *out, size_t outlen)
{
    const char *val;
    size_t i = 0;

    if (json_find_key(json, key, &val) != 0 || *val != '"')
        return -1;
    val++;
    while (*val && *val != '"') {
        if (*val == '\\' || i + 1 >= outlen)
            return -1;
        out[i++] = *val++;
    }
    if (*val != '"')
        return -1;
    out[i] = '\0';
    return 0;
}

static int json_number(const char *json, const char *key, double *out)
{
    const char *val;
    char *end;

    if (json_find_key(json, key, &val) != 0 || *val == '"')
        return -1;
    *out = strtod(val, &end);
    return (end == val || !isfinite(*out)) ? -1 : 0;
}

static uint32_t last_apply_us;
static uint32_t last_spi_us;

static void format_state(const ad9833_t *d, char *out, size_t outlen)
{
    double period = d->freq_hz > 0 ? 1.0 / d->freq_hz : 0;
    snprintf(out, outlen,
             "{\"type\":\"fg.state\",\"channel\":0,\"enabled\":%s,\"waveType\":\"%s\","
             "\"frequency\":%.6f,\"actualFrequency\":%.6f,\"period\":%.9g,\"phase\":%.3f,"
             "\"spiUs\":%u,\"applyUs\":%u}",
             d->enabled ? "true" : "false", ad9833_wave_name(d->wave),
             d->freq_hz, d->freq_actual, period, d->phase_deg,
             last_spi_us, last_apply_us);
}

static int hw_ready;

/* Applies one browser command. Returns 0 and leaves the chip updated, or -1 and fills err. */
static int apply_command(ad9833_t *d, const char *json, char *err, size_t errlen)
{
    char cmd[64];

    if (!hw_ready) {
        snprintf(err, errlen, "function generator is not available");
        return -1;
    }
    char wave[32];
    double v;
    int channel = 0;

    if (json_string(json, "cmd", cmd, sizeof cmd) != 0) {
        snprintf(err, errlen, "bad JSON");
        return -1;
    }
    if (json_number(json, "channel", &v) == 0)
        channel = (int)v;
    if (channel < 0 || channel >= FG_CHANNELS) {
        snprintf(err, errlen, "channel %d does not exist (this board has %d)", channel, FG_CHANNELS);
        return -1;
    }

    if (!strcmp(cmd, "fg.getState"))
        return 0;

    if (!strcmp(cmd, "fg.run") || !strcmp(cmd, "fg.stop")) {
        ad9833_set_enabled(d, !strcmp(cmd, "fg.run"));
        ad9833_update(d);
        return 0;
    }

    if (!strcmp(cmd, "fg.setWaveType")) {
        ad9833_wave_t w;
        if (json_string(json, "waveType", wave, sizeof wave) != 0 || ad9833_wave_from_name(wave, &w) != 0) {
            snprintf(err, errlen, "unknown waveType");
            return -1;
        }
        ad9833_set_wave(d, w);
        ad9833_update(d);
        return 0;
    }

    if (!strcmp(cmd, "fg.setFrequency") || !strcmp(cmd, "fg.setPeriod")) {
        int is_period = !strcmp(cmd, "fg.setPeriod");
        const char *key = is_period ? "period" : "frequency";
        if (json_number(json, key, &v) != 0 || (is_period && v <= 0)) {
            snprintf(err, errlen, "fg.%s needs a numeric %s", is_period ? "setPeriod" : "setFrequency", key);
            return -1;
        }
        if (ad9833_set_frequency(d, is_period ? 1.0 / v : v) != 0) {
            snprintf(err, errlen, "frequency out of range (%.1f .. %.0f Hz)",
                     AD9833_MIN_FREQ_HZ, ad9833_max_freq(d));
            return -1;
        }
        ad9833_update(d);
        return 0;
    }

    if (!strcmp(cmd, "fg.setPhase")) {
        if (json_number(json, "phase", &v) != 0 || ad9833_set_phase(d, v) != 0) {
            snprintf(err, errlen, "fg.setPhase needs a numeric phase");
            return -1;
        }
        ad9833_update(d);
        return 0;
    }

    snprintf(err, errlen, "unknown cmd");
    return -1;
}

#ifdef FG_PARSE_TEST

int main(void)
{
    ad9833_t dev;
    char err[192];
    int failed = 0;

    if (ad9833_open(&dev, AD9833_DEFAULT_MCLK_HZ, AD9833_DEFAULT_BAUD_HZ) != 0)
        return 1;
    hw_ready = 1;
    ad9833_set_frequency(&dev, 1000);
    ad9833_update(&dev);

    if (apply_command(&dev, "{\"cmd\":\"fg.setFrequency\",\"channel\":0,\"frequency\":12500000}", err, sizeof err) != 0)
        failed = 1;
    if (fabs(dev.freq_hz - 12500000.0) > 0.1)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.setWaveType\",\"channel\":0,\"waveType\":\"triangle\"}", err, sizeof err) != 0)
        failed = 1;
    if (dev.wave != AD9833_TRIANGLE)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.run\",\"channel\":0}", err, sizeof err) != 0 || !dev.enabled)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.setFrequency\",\"channel\":0,\"frequency\":99999999}", err, sizeof err) == 0)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.setWaveType\",\"channel\":0,\"waveType\":\"sine\\nRUN\"}", err, sizeof err) == 0)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.setFrequency\",\"channel\":1,\"frequency\":100}", err, sizeof err) == 0)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.bogus\",\"channel\":0}", err, sizeof err) == 0)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.setPhase\",\"channel\":0,\"phase\":90}", err, sizeof err) != 0)
        failed = 1;
    if (apply_command(&dev, "{\"cmd\":\"fg.stop\",\"channel\":0}", err, sizeof err) != 0 || dev.enabled)
        failed = 1;
    {
        char state[FG_MSG_MAX];
        format_state(&dev, state, sizeof state);
        if (!strstr(state, "\"enabled\":false") || !strstr(state, "\"waveType\":\"triangle\""))
            failed = 1;
    }

    ad9833_close(&dev);
    if (failed) {
        fprintf(stderr, "parse test failed: %s\n", err);
        return 1;
    }
    printf("ok\n");
    return 0;
}

#else /* the WebSocket server */

#include <libwebsockets.h>
#include <signal.h>
#include <time.h>
#include "fg_ws.h"

typedef struct {
    char rx[FG_RX_MAX];
    size_t rx_len;
    int saw_gen;
    int force_state;
    char error[192];
    int has_error;
    uint32_t recv_us;
} fg_session;

static ad9833_t dev;
static char state_json[FG_MSG_MAX];
static int state_gen = 1;

static uint32_t mono_us(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    /* 64-bit: long is 32 bits on the 32-bit Pi OS, and tv_sec * 1e6 overflowed it after 36 min of uptime. */
    return (uint32_t)((uint64_t)t.tv_sec * 1000000u + (uint64_t)(t.tv_nsec / 1000L));
}
static const struct lws_protocols *fg_proto;

static void publish_state(struct lws *wsi)
{
    format_state(&dev, state_json, sizeof state_json);
    state_gen++;
    lws_callback_on_writable_all_protocol(lws_get_context(wsi), fg_proto);
}

static int ws_callback(struct lws *wsi, enum lws_callback_reasons reason,
                       void *user, void *in, size_t len)
{
    fg_session *ps = (fg_session *)user;

    switch (reason) {
    case LWS_CALLBACK_ESTABLISHED:
        if (ps) {
            memset(ps, 0, sizeof *ps);
            ps->saw_gen = 0;
            ps->force_state = 1;
        }
        fprintf(stderr, "function generator client connected\n");
        lws_callback_on_writable(wsi);
        break;

    case LWS_CALLBACK_CLOSED:
        fprintf(stderr, "function generator client disconnected\n");
        break;

    case LWS_CALLBACK_RECEIVE:
        if (!ps || lws_frame_is_binary(wsi))
            break;
        if (ps->rx_len + len >= sizeof ps->rx) {
            ps->rx_len = 0;
            snprintf(ps->error, sizeof ps->error, "bad JSON");
            ps->has_error = 1;
            lws_callback_on_writable(wsi);
            break;
        }
        memcpy(ps->rx + ps->rx_len, in, len);
        ps->rx_len += len;
        if (lws_remaining_packet_payload(wsi) != 0)
            break;
        ps->rx[ps->rx_len] = '\0';
        ps->rx_len = 0;
        {
            uint32_t t0 = mono_us();
            uint32_t seq0 = ad9833_update_count();
            int rejected = apply_command(&dev, ps->rx, ps->error, sizeof ps->error) != 0;
            last_apply_us = mono_us() - t0;
            last_spi_us = ad9833_update_count() == seq0 ? 0 : ad9833_last_update_us();
            ps->recv_us = t0;
            fprintf(stderr, "FG_TIME apply_us=%u spi_us=%u\n", last_apply_us, last_spi_us);
            if (rejected) {
                ps->has_error = 1;
                fprintf(stderr, "rejected: %s\n", ps->error);
                lws_callback_on_writable(wsi);
            } else {
                publish_state(wsi);
                fprintf(stderr, "%s\n", state_json);
            }
        }
        break;

    case LWS_CALLBACK_SERVER_WRITEABLE:
        if (!ps)
            break;
        {
            unsigned char buf[LWS_PRE + FG_MSG_MAX];
            const char *msg;
            size_t n;

            if (ps->has_error) {
                char err_json[FG_MSG_MAX];
                snprintf(err_json, sizeof err_json,
                         "{\"type\":\"fg.error\",\"channel\":0,\"message\":\"%s\"}", ps->error);
                ps->has_error = 0;
                msg = err_json;
                n = strlen(msg);
                if (n >= FG_MSG_MAX)
                    n = FG_MSG_MAX - 1;
                memcpy(&buf[LWS_PRE], msg, n);
                if (lws_write(wsi, &buf[LWS_PRE], n, LWS_WRITE_TEXT) < 0)
                    return -1;
                break;
            }
            if (ps->force_state || ps->saw_gen != state_gen) {
                n = strlen(state_json);
                memcpy(&buf[LWS_PRE], state_json, n);
                if (lws_write(wsi, &buf[LWS_PRE], n, LWS_WRITE_TEXT) < 0)
                    return -1;
                if (ps->recv_us) {
                    fprintf(stderr, "FG_TIME reply_us=%u\n", mono_us() - ps->recv_us);
                    ps->recv_us = 0;
                }
                ps->saw_gen = state_gen;
                ps->force_state = 0;
            }
        }
        break;

    default:
        break;
    }
    return 0;
}

int fg_hw_open(double mclk_hz, int baud_hz, double start_hz)
{
    if (hw_ready)
        return 0;
    if (ad9833_open(&dev, mclk_hz, baud_hz) != 0)
        return -1;
    if (ad9833_set_frequency(&dev, start_hz) != 0) {
        ad9833_close(&dev);
        return -2;
    }
    ad9833_update(&dev);
    {
        uint32_t min_us = UINT32_MAX, max_us = 0;
        uint64_t sum_us = 0;
        const int samples = 30;
        int i;
        /* Same six SPI words per update as a running output, but with the output kept off (RESET held):
           the timing is the same, and nothing connected to SG_OUT sees about 60 ms of sine/triangle at start-up. */
        ad9833_set_enabled(&dev, 0);
        for (i = 0; i < samples; i++) {
            uint32_t us;
            ad9833_set_wave(&dev, (i & 1) ? AD9833_TRIANGLE : AD9833_SINE);
            ad9833_update(&dev);
            us = ad9833_last_update_us();
            sum_us += us;
            if (us < min_us) min_us = us;
            if (us > max_us) max_us = us;
        }
        ad9833_set_wave(&dev, AD9833_SINE);
        ad9833_set_frequency(&dev, start_hz);
        ad9833_set_enabled(&dev, 0);
        ad9833_update(&dev);
        fprintf(stderr, "FG_TIME startup n=%d spi_us min=%u mean=%u max=%u\n",
                samples, min_us, (uint32_t)(sum_us / samples), max_us);
    }
    format_state(&dev, state_json, sizeof state_json);
    hw_ready = 1;
    return 0;
}

void fg_hw_close(void)
{
    if (!hw_ready)
        return;
    ad9833_close(&dev);
    hw_ready = 0;
}

void fg_ws_prepare(struct lws_protocols *slot)
{
    memset(slot, 0, sizeof *slot);
    slot->name = "fg";
    slot->callback = ws_callback;
    slot->per_session_data_size = sizeof(fg_session);
    slot->rx_buffer_size = FG_RX_MAX;
    fg_proto = slot;
}

#ifdef FG_STANDALONE

static volatile sig_atomic_t stop_requested;

static void on_signal(int sig)
{
    (void)sig;
    stop_requested = 1;
}

static void usage(const char *prog)
{
    fprintf(stderr,
            "Usage: %s [-P <port>] [-f <hz>] [-m <mclk hz>] [-b <spi baud hz>]\n"
            "  -P  WebSocket port (default 8081)\n"
            "  -f  startup frequency (default 1000)\n"
            "  -m  AD9833 clock (default 25000000)\n"
            "  -b  bit-bang SPI clock (default 50000)\n", prog);
}

int main(int argc, char **argv)
{
    double mclk = AD9833_DEFAULT_MCLK_HZ;
    int baud = AD9833_DEFAULT_BAUD_HZ;
    double start_freq = 1000.0;
    int port = 8081;
    struct lws_context *ctx;
    struct lws_protocols protocols[2];
    struct lws_context_creation_info info;

    for (int i = 1; i < argc; i++) {
        char *end = NULL;
        double v;
        if (!strcmp(argv[i], "-P") && i + 1 < argc) port = atoi(argv[++i]);
        else if (!strcmp(argv[i], "-f") && i + 1 < argc) { v = strtod(argv[++i], &end); if (end != argv[i]) start_freq = v; }
        else if (!strcmp(argv[i], "-m") && i + 1 < argc) { v = strtod(argv[++i], &end); if (end != argv[i]) mclk = v; }
        else if (!strcmp(argv[i], "-b") && i + 1 < argc) { v = strtod(argv[++i], &end); if (end != argv[i]) baud = (int)v; }
        else { usage(argv[0]); return 2; }
    }

    setvbuf(stdout, NULL, _IOLBF, 0);
    setvbuf(stderr, NULL, _IOLBF, 0);

    {
        int hw = fg_hw_open(mclk, baud, start_freq);
        if (hw == -2) {
            fprintf(stderr, "rpi_fg_web: startup frequency out of range\n");
            return 2;
        }
        if (hw != 0) {
            fprintf(stderr, "rpi_fg_web: cannot access GPIO (is the user in the gpio group?)\n");
            return 1;
        }
    }

    memset(protocols, 0, sizeof protocols);
    fg_ws_prepare(&protocols[0]);
    memset(&info, 0, sizeof info);
    info.port = port;
    info.protocols = protocols;
    info.pt_serv_buf_size = LWS_PRE + FG_RX_MAX;
    info.gid = -1;
    info.uid = -1;

    ctx = lws_create_context(&info);
    if (!ctx) {
        fprintf(stderr, "rpi_fg_web: libwebsockets failed to listen on port %d\n", port);
        fg_hw_close();
        return 1;
    }

    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    fprintf(stderr, "function generator WebSocket server on :%d/ws (subprotocol fg)\n", port);

    while (!stop_requested)
        lws_service(ctx, 200);

    fprintf(stderr, "stopping\n");
    lws_context_destroy(ctx);
    fg_hw_close();
    return 0;
}

#endif /* FG_STANDALONE */
#endif /* the WebSocket server */
