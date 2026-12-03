#!/usr/bin/env bash
# Starts the oscilloscope server (:8080) and the function generator server (:8081)
# with one command. Ctrl+C stops both. Run it as your normal user (not with sudo);
# only the oscilloscope server is started through sudo, because it needs DMA access.
#
#   ./start-labsoft.sh
#   SCOPE_ARGS="-W -H -K 12500000 -N 2000 -R 100000" ./start-labsoft.sh
#   FG_ARGS="-f 440" ./start-labsoft.sh

set -u
ROOT="$(cd "$(dirname "$0")" && pwd)"
SCOPE_DIR="$ROOT/WebServer/Oscilloscope"
FG_DIR="$ROOT/WebServer/FunctionGenerator"

SCOPE_ARGS="${SCOPE_ARGS:--W -H -K 12500000 -N 2000 -R 200000}"
FG_ARGS="${FG_ARGS:-}"

if [ "$(id -u)" -eq 0 ]; then
    echo "Run this as your normal user, not with sudo (the function generator needs the gpio group)." >&2
    exit 1
fi

[ -x "$SCOPE_DIR/rpi_adc_stream_web" ] || { echo "Missing $SCOPE_DIR/rpi_adc_stream_web. From the repo: cd WebServer && make" >&2; exit 1; }
[ -x "$FG_DIR/rpi_fg" ]                || { echo "Missing $FG_DIR/rpi_fg. From the repo: cd WebServer && make" >&2; exit 1; }

if [ ! -x "$FG_DIR/fg_server/fg_server" ]; then
    if command -v go >/dev/null 2>&1; then
        echo "Building fg_server..."
        (cd "$FG_DIR/fg_server" && go build -o fg_server .) || exit 1
    else
        echo "Missing $FG_DIR/fg_server/fg_server and Go is not installed (see WebServer/FunctionGenerator/readme.md)." >&2
        exit 1
    fi
fi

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

# fg_server runs ./rpi_fg from the current directory
(cd "$FG_DIR" && exec ./fg_server/fg_server $FG_ARGS 2>&1 | sed -u 's/^/[fg]    /') &
pids+=($!)

(cd "$SCOPE_DIR" && exec sudo ./rpi_adc_stream_web $SCOPE_ARGS 2>&1 | sed -u 's/^/[scope] /') &
pids+=($!)

echo "Oscilloscope ws://$(hostname).local:8080/ws   Function generator ws://$(hostname).local:8081/ws"
echo "Press Ctrl+C to stop both."
wait
