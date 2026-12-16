// AD9833 DDS driver, bit-banged SPI mode 2. See ad9833.h for the wiring.
//
// Build with -DFG_SIM to run on a PC without GPIO: every 16-bit word is printed to
// stderr instead of being clocked out.

#include "ad9833.h"

#include <math.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>

#ifndef FG_SIM
#include <fcntl.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#endif

// Control register bits (datasheet table 6)
#define CTRL_B28     0x2000   // v1 leaves this at 0 and uses HLB instead
#define CTRL_HLB     0x1000   // 0: next write is the low 14 frequency bits
#define CTRL_RESET   0x0100
#define CTRL_OPBITEN 0x0020
#define CTRL_DIV2    0x0008
#define CTRL_MODE    0x0002

#define REG_FREQ0    0x4000
#define REG_PHASE0   0xC000

#define TWO_POW_28   268435456.0

#ifndef FG_SIM
// ---------------------------------------------------------------------------------
// GPIO through /dev/gpiomem (no root needed, user must be in the "gpio" group)
// ---------------------------------------------------------------------------------
#define GPIO_MAP_SIZE 4096
#define GPFSEL0  0
#define GPSET0   7     // 0x1c / 4
#define GPCLR0  10     // 0x28 / 4

static volatile uint32_t *gpio_reg;

static void gpio_make_output(int pin)
{
    int reg = GPFSEL0 + pin / 10;
    int sh  = (pin % 10) * 3;
    gpio_reg[reg] = (gpio_reg[reg] & ~(7u << sh)) | (1u << sh);
}

static inline void gpio_write(int pin, int v)
{
    if (v) gpio_reg[GPSET0] = 1u << pin;
    else   gpio_reg[GPCLR0] = 1u << pin;
}

static long half_period_ns;
#endif

static uint32_t update_us;
static uint32_t update_count;

uint32_t ad9833_last_update_us(void)
{
    return update_us;
}

uint32_t ad9833_update_count(void)
{
    return update_count;
}

#ifndef FG_SIM

static inline void delay_half(void)
{
    struct timespec t0, t;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    do {
        clock_gettime(CLOCK_MONOTONIC, &t);
    } while ((t.tv_sec - t0.tv_sec) * 1000000000L + (t.tv_nsec - t0.tv_nsec) < half_period_ns);
}
#endif

static void spi_write16(uint16_t w)
{
#ifdef FG_SIM
    fprintf(stderr, "SIM word 0x%04X\n", w);
#else
    gpio_write(AD9833_PIN_SCLK, 1);
    gpio_write(AD9833_PIN_FSYNC, 0);
    delay_half();
    for (int i = 15; i >= 0; i--) {
        gpio_write(AD9833_PIN_SDATA, (w >> i) & 1);
        delay_half();
        gpio_write(AD9833_PIN_SCLK, 0);     // falling edge latches the bit
        delay_half();
        gpio_write(AD9833_PIN_SCLK, 1);
    }
    delay_half();
    gpio_write(AD9833_PIN_FSYNC, 1);
    delay_half();
#endif
}

static uint16_t control_word(const ad9833_t *d, int force_reset, int hlb)
{
    uint16_t c = hlb ? CTRL_HLB : 0;
    switch (d->wave) {
    case AD9833_TRIANGLE: c |= CTRL_MODE; break;
    case AD9833_SQUARE:   c |= CTRL_OPBITEN | CTRL_DIV2; break;   // MSB out at full frequency
    default: break;
    }
    if (force_reset || !d->enabled || d->wave == AD9833_DC)
        c |= CTRL_RESET;
    return c;
}

double ad9833_max_freq(const ad9833_t *d)
{
    return d->mclk_hz / 2.0;
}

int ad9833_open(ad9833_t *d, double mclk_hz, int baud_hz)
{
    memset(d, 0, sizeof *d);
    d->mclk_hz   = mclk_hz > 0 ? mclk_hz : AD9833_DEFAULT_MCLK_HZ;
    d->baud_hz   = baud_hz > 0 ? baud_hz : AD9833_DEFAULT_BAUD_HZ;
    d->enabled   = 0;
    d->wave      = AD9833_SINE;
    d->freq_hz   = 1000.0;
    d->phase_deg = 0.0;

#ifndef FG_SIM
    int fd = open("/dev/gpiomem", O_RDWR | O_SYNC);
    if (fd < 0) {
        perror("open /dev/gpiomem");
        return -1;
    }
    void *m = mmap(NULL, GPIO_MAP_SIZE, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
    close(fd);
    if (m == MAP_FAILED) {
        perror("mmap /dev/gpiomem");
        return -1;
    }
    gpio_reg = (volatile uint32_t *)m;
    half_period_ns = 500000000L / d->baud_hz;

    gpio_write(AD9833_PIN_FSYNC, 1);        // idle levels before the pins become outputs
    gpio_write(AD9833_PIN_SCLK, 1);
    gpio_write(AD9833_PIN_SDATA, 0);
    gpio_make_output(AD9833_PIN_FSYNC);
    gpio_make_output(AD9833_PIN_SCLK);
    gpio_make_output(AD9833_PIN_SDATA);
#endif
    return 0;
}

void ad9833_close(ad9833_t *d)
{
    if (d->initialized) {
        d->enabled = 0;
        spi_write16(control_word(d, 1, 0));
    }
#ifndef FG_SIM
    if (gpio_reg) {
        munmap((void *)gpio_reg, GPIO_MAP_SIZE);
        gpio_reg = NULL;
    }
#endif
}

int ad9833_set_frequency(ad9833_t *d, double hz)
{
    if (!isfinite(hz) || hz < AD9833_MIN_FREQ_HZ || hz > ad9833_max_freq(d))
        return -1;
    d->freq_hz = hz;
    return 0;
}

int ad9833_set_phase(ad9833_t *d, double degrees)
{
    if (!isfinite(degrees))
        return -1;
    degrees = fmod(degrees, 360.0);
    if (degrees < 0)
        degrees += 360.0;
    d->phase_deg = degrees;
    return 0;
}

int ad9833_set_wave(ad9833_t *d, ad9833_wave_t wave)
{
    if (wave < AD9833_SINE || wave > AD9833_DC)
        return -1;
    d->wave = wave;
    return 0;
}

void ad9833_set_enabled(ad9833_t *d, int enabled)
{
    d->enabled = enabled ? 1 : 0;
}

void ad9833_update(ad9833_t *d)
{
#ifndef FG_SIM
    struct timespec t0, t1;
    clock_gettime(CLOCK_MONOTONIC, &t0);
#endif
    /* Nearest step of MCLK / 2^28 (0.0931 Hz at 25 MHz). v1 truncates, which set 1 Hz to 0.931 Hz (-6.9 %);
       rounding gives 1.024 Hz (+2.4 %) and halves the worst error at every frequency (A2, 10 Dec 2026). */
    uint32_t fw = (uint32_t)(d->freq_hz * TWO_POW_28 / d->mclk_hz + 0.5);
    if (fw > 0x0FFFFFFF)
        fw = 0x0FFFFFFF;
    d->freq_actual = fw * d->mclk_hz / TWO_POW_28;

    /* Phase word: 4096 steps per turn (datasheet: phase shift = 2 pi / 4096 x PHASEREG), so degrees x 4096 / 360,
       rounded. LABSoft v1 AD9833::phase divided degrees by 2 pi instead of 360, which set 90 deg to word 1327
       (116.6 deg) and wrapped above about 9 deg; changed 16 Dec 2026 (Claude Duet review). */
    double wrapped = fmod(d->phase_deg, 360.0);
    uint16_t pw = (uint16_t)((uint32_t)(wrapped * 4096.0 / 360.0 + 0.5) & 0x0FFFu);

    /*
     * v1 AD9833::frequency with B28 left off:
     *   HLB = 0, then the low 14 bits
     *   HLB = 1, then the high 14 bits
     * RESET stays on until both halves and the phase word are stored, then the
     * run/stop bit is applied. Writing the low half with HLB set put 0x29F1 in
     * the high half and the Discovery measured about 18.5 MHz.
     */
    spi_write16(control_word(d, 1, 0));
    spi_write16(REG_FREQ0 | (fw & 0x3FFF));
    spi_write16(control_word(d, 1, 1));
    spi_write16(REG_FREQ0 | ((fw >> 14) & 0x3FFF));
    spi_write16(REG_PHASE0 | pw);
    spi_write16(control_word(d, 0, 0));
    d->initialized = 1;
#ifndef FG_SIM
    clock_gettime(CLOCK_MONOTONIC, &t1);
    update_us = (uint32_t)((t1.tv_sec - t0.tv_sec) * 1000000L + (t1.tv_nsec - t0.tv_nsec) / 1000L);
#else
    update_us = 0;
#endif
    update_count++;
}

static const struct { const char *name; ad9833_wave_t wave; } wave_names[] = {
    { "sine",     AD9833_SINE     },
    { "triangle", AD9833_TRIANGLE },
    { "square",   AD9833_SQUARE   },
    { "dc",       AD9833_DC       },
};

const char *ad9833_wave_name(ad9833_wave_t wave)
{
    for (size_t i = 0; i < sizeof wave_names / sizeof wave_names[0]; i++)
        if (wave_names[i].wave == wave)
            return wave_names[i].name;
    return "sine";
}

int ad9833_wave_from_name(const char *name, ad9833_wave_t *wave)
{
    for (size_t i = 0; i < sizeof wave_names / sizeof wave_names[0]; i++) {
        if (strcasecmp(name, wave_names[i].name) == 0) {
            *wave = wave_names[i].wave;
            return 0;
        }
    }
    return -1;
}
