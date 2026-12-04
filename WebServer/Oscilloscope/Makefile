# Makefile for RPi ADC Streaming
#
# Usage:
#   make        - Build all programs
#   make clean  - Remove compiled files

# Compiler and flags
CC = gcc
CFLAGS = -Wall
LWS_CFLAGS := $(shell pkg-config --cflags libwebsockets 2>/dev/null)
LWS_LIBS := $(shell pkg-config --libs libwebsockets 2>/dev/null)

# Shared source file
UTILS = rpi_dma_utils.c

# Targets
all: rpi_disp_dma rpi_adc_stream rpi_adc_stream_web

rpi_disp_dma: rpi_disp_dma.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_disp_dma rpi_disp_dma.c $(UTILS)

rpi_adc_stream: rpi_adc_stream.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_adc_stream rpi_adc_stream.c $(UTILS)

rpi_adc_stream_web: rpi_adc_stream_web.c $(UTILS) dg1_log.c dg1_log.h ../FunctionGenerator/rpi_fg_web.c ../FunctionGenerator/ad9833.c ../FunctionGenerator/fg_ws.h ../FunctionGenerator/ad9833.h
	$(CC) $(CFLAGS) -I../FunctionGenerator $(LWS_CFLAGS) -o rpi_adc_stream_web rpi_adc_stream_web.c $(UTILS) dg1_log.c ../FunctionGenerator/rpi_fg_web.c ../FunctionGenerator/ad9833.c $(LWS_LIBS) -lpthread -lm

rpi_websocket_server: rpi_websocket_server.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_websocket_server rpi_websocket_server.c $(UTILS) -lwebsockets

clean:
	rm -f rpi_disp_dma rpi_adc_stream rpi_adc_stream_web

.PHONY: all clean
