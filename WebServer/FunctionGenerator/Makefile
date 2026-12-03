# Makefile for the LABSoft v2 function generator (Raspberry Pi)
#
# Usage:
#   make          - build rpi_fg (terminal) and rpi_fg_web (WebSocket server)
#   make sim      - build rpi_fg_sim, which prints the AD9833 words instead of using GPIO
#   make clean
#
# rpi_fg_web uses libwebsockets, the same library as the oscilloscope server.
#   sudo apt install libwebsockets-dev

CC = gcc
CFLAGS = -Wall -O2 -std=gnu99
LWS_CFLAGS := $(shell pkg-config --cflags libwebsockets 2>/dev/null)
LWS_LIBS := $(shell pkg-config --libs libwebsockets 2>/dev/null)

all: rpi_fg rpi_fg_web

rpi_fg: rpi_fg.c ad9833.c ad9833.h
	$(CC) $(CFLAGS) -o rpi_fg rpi_fg.c ad9833.c -lm

rpi_fg_web: rpi_fg_web.c ad9833.c ad9833.h fg_ws.h
	@test -n "$(LWS_LIBS)" || { echo "libwebsockets-dev is required (sudo apt install libwebsockets-dev)"; exit 1; }
	$(CC) $(CFLAGS) -DFG_STANDALONE $(LWS_CFLAGS) -o rpi_fg_web rpi_fg_web.c ad9833.c $(LWS_LIBS) -lm

sim: rpi_fg_sim

rpi_fg_sim: rpi_fg.c ad9833.c ad9833.h
	$(CC) $(CFLAGS) -DFG_SIM -o rpi_fg_sim rpi_fg.c ad9833.c -lm

clean:
	rm -f rpi_fg rpi_fg_web rpi_fg_sim rpi_fg_sim.exe

.PHONY: all sim clean
