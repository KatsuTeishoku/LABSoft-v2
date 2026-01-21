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
all: rpi_disp_dma rpi_adc_stream

rpi_disp_dma: rpi_disp_dma.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_disp_dma rpi_disp_dma.c $(UTILS)

rpi_adc_stream: rpi_adc_stream.c $(UTILS)
	$(CC) $(CFLAGS) -o rpi_adc_stream rpi_adc_stream.c $(UTILS)

clean:
	rm -f rpi_disp_dma rpi_adc_stream

.PHONY: all clean
