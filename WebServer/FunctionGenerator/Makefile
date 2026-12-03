# Makefile for the LABSoft v2 function generator helper (Raspberry Pi)
#
# Usage:
#   make          - build rpi_fg and fg_server (fg_server needs Go 1.22 or newer)
#   make sim      - build rpi_fg_sim, which prints the AD9833 words instead of using GPIO
#   make clean

CC = gcc
CFLAGS = -Wall -O2 -std=gnu99

all: rpi_fg fg_server/fg_server

rpi_fg: rpi_fg.c ad9833.c ad9833.h
	$(CC) $(CFLAGS) -o rpi_fg rpi_fg.c ad9833.c -lm

fg_server/fg_server: fg_server/main.go fg_server/go.mod fg_server/go.sum
	@command -v go >/dev/null 2>&1 || { echo "Go 1.22 or newer is required to build fg_server."; exit 1; }
	cd fg_server && go build -o fg_server .

sim: rpi_fg_sim

rpi_fg_sim: rpi_fg.c ad9833.c ad9833.h
	$(CC) $(CFLAGS) -DFG_SIM -o rpi_fg_sim rpi_fg.c ad9833.c -lm

clean:
	rm -f rpi_fg rpi_fg_sim rpi_fg_sim.exe fg_server/fg_server

.PHONY: all sim clean
