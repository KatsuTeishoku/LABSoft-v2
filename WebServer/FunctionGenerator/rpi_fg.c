// rpi_fg: AD9833 function generator hardware helper for LABSoft v2.
//
// Reads one command per line on stdin, answers with one line on stdout.
// The Go WebSocket gateway (fg_server) starts this program and relays the browser's
// JSON commands to it, the same way stream_webServer.go relays rpi_adc_stream.
// It can also be used by hand from a terminal.
//
// Commands (case-insensitive):
//   RUN                     start the waveform
//   STOP                    hold the output at mid-scale (AD9833 RESET)
//   WAVE sine|triangle|square|dc
//   FREQ <hz>               0.1 .. MCLK/2
//   PERIOD <seconds>        same as FREQ with 1/seconds
//   PHASE <degrees>         wrapped into 0..360
//   GET                     report the state
//   QUIT                    stop the output and exit
//
// Replies:
//   STATE enabled=<0|1> wave=<name> freq=<requested hz> actual=<hz the 28-bit word gives> phase=<deg>
//   ERR <message>

#include <ctype.h>
#include <math.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "ad9833.h"

static ad9833_t dev;
static volatile sig_atomic_t stop_requested;

static void on_signal(int sig)
{
    (void)sig;
    stop_requested = 1;
}

static void print_state(void)
{
    printf("STATE enabled=%d wave=%s freq=%.6f actual=%.6f phase=%.3f\n",
           dev.enabled, ad9833_wave_name(dev.wave), dev.freq_hz, dev.freq_actual, dev.phase_deg);
    fflush(stdout);
}

static void print_err(const char *msg)
{
    printf("ERR %s\n", msg);
    fflush(stdout);
}

static int parse_double(const char *s, double *out)
{
    char *end;
    if (!s || !*s)
        return -1;
    *out = strtod(s, &end);
    while (*end && isspace((unsigned char)*end))
        end++;
    return (*end == '\0' && isfinite(*out)) ? 0 : -1;
}

// Returns 1 to keep running, 0 to quit.
static int handle_line(char *line)
{
    char *cmd = strtok(line, " \t\r\n");
    char *arg = strtok(NULL, " \t\r\n");
    double v;

    if (!cmd)
        return 1;

    if (!strcasecmp(cmd, "QUIT"))
        return 0;

    if (!strcasecmp(cmd, "GET")) {
        print_state();
    } else if (!strcasecmp(cmd, "RUN") || !strcasecmp(cmd, "STOP")) {
        ad9833_set_enabled(&dev, !strcasecmp(cmd, "RUN"));
        ad9833_update(&dev);
        print_state();
    } else if (!strcasecmp(cmd, "WAVE")) {
        ad9833_wave_t w;
        if (!arg || ad9833_wave_from_name(arg, &w) != 0) {
            print_err("wave must be sine, triangle, square or dc");
        } else {
            ad9833_set_wave(&dev, w);
            ad9833_update(&dev);
            print_state();
        }
    } else if (!strcasecmp(cmd, "FREQ") || !strcasecmp(cmd, "PERIOD")) {
        int is_period = !strcasecmp(cmd, "PERIOD");
        if (parse_double(arg, &v) != 0 || (is_period && v <= 0)) {
            print_err("bad number");
        } else {
            double hz = is_period ? 1.0 / v : v;
            if (ad9833_set_frequency(&dev, hz) != 0) {
                char msg[96];
                snprintf(msg, sizeof msg, "frequency out of range (%.1f .. %.0f Hz)",
                         AD9833_MIN_FREQ_HZ, ad9833_max_freq(&dev));
                print_err(msg);
            } else {
                ad9833_update(&dev);
                print_state();
            }
        }
    } else if (!strcasecmp(cmd, "PHASE")) {
        if (parse_double(arg, &v) != 0 || ad9833_set_phase(&dev, v) != 0) {
            print_err("bad number");
        } else {
            ad9833_update(&dev);
            print_state();
        }
    } else {
        print_err("unknown command");
    }
    return 1;
}

static void usage(const char *prog)
{
    fprintf(stderr,
            "Usage: %s [-f <hz>] [-m <mclk hz>] [-b <spi baud hz>]\n"
            "  -f  startup frequency (default 1000)\n"
            "  -m  AD9833 clock (default 25000000)\n"
            "  -b  bit-bang SPI clock (default 50000)\n"
            "Commands are read from stdin, see the header of rpi_fg.c.\n", prog);
}

int main(int argc, char **argv)
{
    double mclk = AD9833_DEFAULT_MCLK_HZ;
    int baud = AD9833_DEFAULT_BAUD_HZ;
    double start_freq = 1000.0;

    for (int i = 1; i < argc; i++) {
        double v;
        if (!strcmp(argv[i], "-f") && i + 1 < argc && parse_double(argv[++i], &v) == 0) start_freq = v;
        else if (!strcmp(argv[i], "-m") && i + 1 < argc && parse_double(argv[++i], &v) == 0) mclk = v;
        else if (!strcmp(argv[i], "-b") && i + 1 < argc && parse_double(argv[++i], &v) == 0) baud = (int)v;
        else { usage(argv[0]); return 2; }
    }

    if (ad9833_open(&dev, mclk, baud) != 0) {
        fprintf(stderr, "rpi_fg: cannot access GPIO (is the user in the gpio group?)\n");
        return 1;
    }
    if (ad9833_set_frequency(&dev, start_freq) != 0) {
        fprintf(stderr, "rpi_fg: startup frequency out of range\n");
        ad9833_close(&dev);
        return 2;
    }

    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    ad9833_update(&dev);     // RESET, default frequency, sine: output held at mid-scale
    print_state();

    char line[256];
    while (!stop_requested && fgets(line, sizeof line, stdin)) {
        if (!handle_line(line))
            break;
    }

    ad9833_close(&dev);      // leaves the AD9833 in RESET
    return 0;
}
