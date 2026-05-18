# Makefile for RPi ADC Streaming
#
# Usage:
#   make        - Build all programs
#   make clean  - Remove compiled files

# Compiler and flags
CC = gcc
CFLAGS = -Wall

# Shared source file
UTILS = rpi_dma_utils.c

# Targets
all: rpi_disp_dma rpi_adc_stream rpi_adc_stream_web

rpi_disp_dma: rpi_disp_dma.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_disp_dma rpi_disp_dma.c $(UTILS)

rpi_adc_stream: rpi_adc_stream.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_adc_stream rpi_adc_stream.c $(UTILS)

rpi_adc_stream_web: rpi_adc_stream_web.c $(UTILS)
    $(CC) $(CFLAGS) $(LWS_CFLAGS) -o rpi_adc_stream_web rpi_adc_stream_web.c $(UTILS) $(LWS_LIBS)

rpi_websocket_server: rpi_websocket_server.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_websocket_server rpi_websocket_server.c $(UTILS) -lwebsockets

clean:
	rm -f rpi_disp_dma rpi_adc_stream rpi_adc_stream_web

.PHONY: all clean
