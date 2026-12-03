// AD9833 DDS driver for the LABSoft v2 function generator (Raspberry Pi).
//
// Hardware (signal-generator-ckt, AD9833 module on socket J1, same pins as LABSoft v1):
//   J1.3  FSYNC (chip select, active low)   GPIO13
//   J1.4  SCLK                              GPIO6
//   J1.5  SDATA (MOSI)                      GPIO4
//   J1.7  VCC +5V    J1.2 AGND   J1.6 DGND  J1.1 OUT -> R5 -> LF412 output stage
//
// The AD9833 is written with a bit-banged SPI bus, mode 2 (SCLK idles high, data is
// latched on the falling edge), 16-bit words, MSB first.

#ifndef AD9833_H
#define AD9833_H

#include <stdint.h>

#define AD9833_PIN_FSYNC   13
#define AD9833_PIN_SCLK     6
#define AD9833_PIN_SDATA    4

#define AD9833_DEFAULT_MCLK_HZ  25000000.0   // module crystal (LABSoft v1: REFERENCE_CLOCK_FREQUENCY)
#define AD9833_DEFAULT_BAUD_HZ  50000        // SPI clock (LABSoft v1: IC_FREQUENCY)
#define AD9833_MIN_FREQ_HZ      0.1          // LABSoft v1 MIN_FREQUENCY
// Maximum output frequency is MCLK / 2 (12.5 MHz with a 25 MHz clock).

typedef enum {
    AD9833_SINE = 0,
    AD9833_TRIANGLE,
    AD9833_SQUARE,
    AD9833_DC            // output held at mid-scale (RESET asserted)
} ad9833_wave_t;

typedef struct {
    double        mclk_hz;
    int           baud_hz;
    int           enabled;       // 0: output held at mid-scale (RESET), 1: waveform running
    ad9833_wave_t wave;
    double        freq_hz;       // requested frequency
    double        phase_deg;     // 0 .. 360
    double        freq_actual;   // frequency the 28-bit tuning word really gives
    int           initialized;
} ad9833_t;

// Maps GPIO registers and sets FSYNC/SCLK/SDATA as outputs. Returns 0 on success.
int  ad9833_open(ad9833_t *d, double mclk_hz, int baud_hz);
// Puts the output in RESET and releases the GPIO mapping.
void ad9833_close(ad9833_t *d);

double ad9833_max_freq(const ad9833_t *d);

// Setters only change the in-memory state; call ad9833_update() to program the chip.
// They return 0 on success, -1 if the value is rejected.
int  ad9833_set_frequency(ad9833_t *d, double hz);
int  ad9833_set_phase(ad9833_t *d, double degrees);
int  ad9833_set_wave(ad9833_t *d, ad9833_wave_t wave);
void ad9833_set_enabled(ad9833_t *d, int enabled);

// Writes control, frequency and phase registers.
void ad9833_update(ad9833_t *d);
// Microseconds spent inside the most recent ad9833_update. 0 in the PC simulation.
uint32_t ad9833_last_update_us(void);
// Increments once per ad9833_update, so a caller can see whether this command wrote the chip.
uint32_t ad9833_update_count(void);

const char   *ad9833_wave_name(ad9833_wave_t wave);
int           ad9833_wave_from_name(const char *name, ad9833_wave_t *wave);

#endif
