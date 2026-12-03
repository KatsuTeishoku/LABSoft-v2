# Build and run both LABSoft v2 servers on the Raspberry Pi.
#
#   make        oscilloscope server and function generator server (both C)
#   make run    start both (oscilloscope :8080, function generator :8081). Ctrl+C stops both
#   make clean
#
#   SCOPE_ARGS="-W -H -K 12500000 -N 2000 -R 100000" make run
#   FG_ARGS="-f 1000" make run

.PHONY: all run clean oscilloscope function-generator

all: oscilloscope function-generator

oscilloscope:
	$(MAKE) -C Oscilloscope

function-generator:
	$(MAKE) -C FunctionGenerator

run: all
	bash ../start-labsoft.sh

clean:
	$(MAKE) -C Oscilloscope clean
	$(MAKE) -C FunctionGenerator clean
