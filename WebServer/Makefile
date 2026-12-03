# Build and run both LABSoft v2 servers on the Raspberry Pi.
#
#   make        oscilloscope server and function generator server (both C)
#   make run    sudo ./Oscilloscope/rpi_adc_stream_web on :8080. Ctrl+C stops it. Do not use sudo make run.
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
