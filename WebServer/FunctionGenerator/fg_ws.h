// Function generator WebSocket protocol, hosted by rpi_adc_stream_web on port 8080.
// The browser selects it with the subprotocol name "fg". The oscilloscope uses "adc-stream".

#ifndef FG_WS_H
#define FG_WS_H

#include <libwebsockets.h>

// 0 on success. -1 if GPIO cannot be opened. The oscilloscope server still runs.
int fg_hw_open(double mclk_hz, int baud_hz, double start_hz);
void fg_hw_close(void);

// Fills one slot in the server's protocol list. Call before lws_create_context.
void fg_ws_prepare(struct lws_protocols *slot);

#endif
