#!/usr/bin/env bash
# Starts the LABSoft WebServer. One process serves both instruments on port 8080:
# oscilloscope subprotocol "adc-stream", function generator subprotocol "fg".
# Ctrl+C stops it. Run this as your normal user, not with sudo; the script
# starts the server through sudo because DMA needs root.
#
#   ./start-labsoft.sh
#   SCOPE_ARGS="-W -H -K 12500000 -N 2000 -R 100000" ./start-labsoft.sh

set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
SCOPE_DIR="$ROOT/WebServer/Oscilloscope"

SCOPE_ARGS="${SCOPE_ARGS:--W -H -K 12500000 -N 2000 -R 200000}"

if [ "$(id -u)" -eq 0 ]; then
    echo "Run this as your normal user, not with sudo." >&2
    exit 1
fi

[ -x "$SCOPE_DIR/rpi_adc_stream_web" ] || { echo "Missing $SCOPE_DIR/rpi_adc_stream_web. From the repo: cd WebServer && make" >&2; exit 1; }

sudo -v || exit 1     # ask for the password now, not in the middle of the output

pids=()
cleanup() {
    trap '' INT TERM
    echo; echo "Stopping servers..."
    for p in "${pids[@]}"; do kill -TERM "$p" 2>/dev/null; done
    sudo pkill -INT -x rpi_adc_stream_web 2>/dev/null
    wait 2>/dev/null
    exit 0
}
trap cleanup INT TERM

(cd "$SCOPE_DIR" && exec sudo ./rpi_adc_stream_web $SCOPE_ARGS 2>&1 | sed -u 's/^/[labsoft] /') &
pids+=($!)

echo "LABSoft WebSocket ws://$(hostname).local:8080/ws"
echo "  oscilloscope subprotocol adc-stream, function generator subprotocol fg"
echo "Press Ctrl+C to stop."
wait
