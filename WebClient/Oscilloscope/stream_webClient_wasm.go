//go:build js && wasm
// +build js,wasm

// To build and compile (Power Shell)
// $env:GOOS="js"
// $env:GOARCH="wasm"
// go build -o stream_webClient.wasm stream_webClient_wasm.go

package main

import (
	"encoding/binary"
	"fmt"
	"syscall/js"
)

const (
	dataMagic    = 0x41444353 // 'ADCS'
	ctrlMagic    = 0x41444343 // 'ADCC'
	trailerMagic = 0x41444354 // 'ADCT'
	ctrlVersion  = 1

	ctrlStart = 1
	ctrlStop  = 2
	ctrlSet   = 3
	ctrlRtt   = 4

	ctrlStatusOpcode = 5
	ctrlMetrics      = 6
	ctrlFrontend     = 7 // sample_rate = channel, sample_count = mux step, flags bit0 = AC
	ctrlSpiClock     = 8 // sample_rate = new SPI clock in Hz (v0.79+)

	ctrlFlagDMA     = 0x2
	ctrlFlagWantACK = 0x8

	wsFeatRNDIS    = 0x80
	wsFeatFrontend = 0x100
	wsFeatSpiClock = 0x200

	statusFrameSize         = 48
	statusFrameRNDISSize    = 64
	statusFrameFrontendSize = 68
	statusFrameSpiClockSize = 72
	trailerFrameSize        = 32
)

var (
	ws                js.Value
	onOpen            js.Func
	onMsg             js.Func
	onErr             js.Func
	onClose           js.Func
	pingProbeFn       js.Func
	reconnectTimerFn  js.Func
	configuredWsURL   string
	lastCtrlSentMs    float64
	pendingPingMs     float64
	lastLivePingMs    float64
	currentSampleRate uint32
	currentSampleCount uint32
	pingIntervalID    js.Value
	reconnectTimerID   js.Value
	reconnectAttempt   uint32
	reconnectBackoffMs int
	reconnectEnabled   bool
	handlersReady      bool
)

const (
	defaultPingIntervalMs    = 2000
	defaultReconnectBaseMs   = 1000
	defaultReconnectMaxMs    = 15000
)

func main() {
	configuredWsURL = getStringConfig("LABSOFT_WS_URL", "ws://lab2pi0host.local:8080/ws")
	sampleCount := getUint32Config("LABSOFT_SAMPLE_COUNT", 2000)
	targetFps := getUint32Config("LABSOFT_TARGET_FPS", 30)
	sampleRate := sampleCount * targetFps
	if rateOverride := getUint32Config("LABSOFT_SAMPLE_RATE", 0); rateOverride > 0 {
		sampleRate = rateOverride
	}
	currentSampleRate = sampleRate
	currentSampleCount = sampleCount
	reconnectBackoffMs = defaultReconnectBaseMs
	reconnectEnabled = true

	logf("LabSoft WASM: ws=%s sampleCount=%d sampleRate=%d", configuredWsURL, sampleCount, sampleRate)

	initWebSocketHandlers()
	connectWebSocket()

	js.Global().Set("LABSOFT_setAcquisition", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 2 {
			return false
		}
		rate := uint32(args[0].Int())
		count := uint32(args[1].Int())
		if rate == 0 || count == 0 {
			currentSampleRate = 0
			currentSampleCount = 0
			if socketReady() {
				_ = sendCtrl(ctrlStop, 0, 0, 0)
				stopPingLoop()
			}
			return true
		}
		currentSampleRate = rate
		currentSampleCount = count
		if !socketReady() {
			return false
		}
		flags := uint32(ctrlFlagWantACK)
		markCtrlSent()
		_ = sendCtrl(ctrlSet, rate, count, flags)
		_ = sendCtrl(ctrlStart, 0, 0, 0)
		startPingLoop()
		return true
	}))

	js.Global().Set("LABSOFT_ackServerSync", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if _, _, ok := syncAcquisitionFromJS(); !ok {
			if len(args) >= 2 {
				rate := uint32(args[0].Int())
				count := uint32(args[1].Int())
				if rate > 0 && count > 0 {
					currentSampleRate = rate
					currentSampleCount = count
				}
			}
		}
		if socketReady() && currentSampleRate > 0 && currentSampleCount > 0 {
			startPingLoop()
		}
		return true
	}))

	js.Global().Set("LABSOFT_sendMetrics", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 3 || !socketReady() {
			return false
		}
		decodeUs := uint32(args[0].Int())
		renderUs := uint32(args[1].Int())
		seq := uint32(args[2].Int())
		_ = sendCtrl(ctrlMetrics, decodeUs, renderUs, seq)
		return true
	}))

	// LABSOFT_setFrontEnd(channel 0|1, muxStep 0..3, ac bool): drives the DG409 gain step and
	// the AC/DC relay of one oscilloscope channel on the Pi. Returns false if the socket is closed.
	js.Global().Set("LABSOFT_setFrontEnd", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 3 || !socketReady() {
			return false
		}
		channel := args[0].Int()
		step := args[1].Int()
		if channel < 0 || channel > 1 || step < 0 || step > 3 {
			return false
		}
		flags := uint32(0)
		if args[2].Truthy() {
			flags = 1
		}
		_ = sendCtrl(ctrlFrontend, uint32(channel), uint32(step), flags)
		return true
	}))

	// LABSOFT_setSpiClock(hz): asks the Pi (v0.79+) to change its SPI clock. Returns false if the
	// socket is closed. The Pi reports the clock it applied in the next STATUS (spiHz).
	js.Global().Set("LABSOFT_setSpiClock", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 1 || !socketReady() {
			return false
		}
		hz := args[0].Int()
		if hz <= 0 {
			return false
		}
		_ = sendCtrl(ctrlSpiClock, uint32(hz), 0, 0)
		return true
	}))

	js.Global().Set("LABSOFT_sendPing", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		sendPingProbe()
		return true
	}))

	js.Global().Set("LABSOFT_kickWsReconnect", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		kickReconnect()
		return nil
	}))

	js.Global().Set("LABSOFT_setWsReconnectEnabled", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) > 0 && args[0].Truthy() {
			reconnectEnabled = true
			return nil
		}
		reconnectEnabled = false
		clearReconnectTimer()
		discardSocket(ws)
		ws = js.Undefined()
		return nil
	}))

	js.Global().Set("LABSOFT_scopeConnect", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		connectWebSocket()
		return nil
	}))

	select {}
}

func initWebSocketHandlers() {
	if handlersReady {
		return
	}
	handlersReady = true

	onOpen = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		reconnectAttempt = 0
		reconnectBackoffMs = defaultReconnectBaseMs
		reportConnectionStatus(true, "Connected")
		joinStreamAfterConnect()
		return nil
	})
	onMsg = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 1 {
			return nil
		}
		data := args[0].Get("data")
		if data.IsNull() || data.IsUndefined() {
			return nil
		}
		routeWebSocketMessage(data)
		return nil
	})
	onErr = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		logf("LabSoft WASM: websocket error")
		handleDisconnect("Connection error · reconnecting…")
		return nil
	})
	onClose = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		logf("LabSoft WASM: websocket closed")
		handleDisconnect("Disconnected · reconnecting…")
		return nil
	})
	reconnectTimerFn = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		reconnectTimerID = js.Undefined()
		connectWebSocket()
		return nil
	})
}

func socketLive(sock js.Value) bool {
	if sock.IsUndefined() || sock.IsNull() {
		return false
	}
	state := sock.Get("readyState").Int()
	return state == 0 || state == 1
}

func discardSocket(sock js.Value) {
	if sock.IsUndefined() || sock.IsNull() {
		return
	}
	defer func() { recover() }()
	sock.Call("close")
}

func clearReconnectTimer() {
	if !reconnectTimerID.IsUndefined() && !reconnectTimerID.IsNull() {
		js.Global().Call("clearTimeout", reconnectTimerID)
		reconnectTimerID = js.Undefined()
	}
}

func reconnectMaxMs() int {
	maxMs := int(getUint32Config("LABSOFT_RECONNECT_MAX_MS", defaultReconnectMaxMs))
	baseMs := int(getUint32Config("LABSOFT_RECONNECT_BASE_MS", defaultReconnectBaseMs))
	if baseMs < 250 {
		baseMs = defaultReconnectBaseMs
	}
	if maxMs < baseMs {
		maxMs = defaultReconnectMaxMs
	}
	return maxMs
}

func kickReconnect() {
	if !reconnectEnabled {
		return
	}
	if socketLive(ws) {
		return
	}
	clearReconnectTimer()
	reconnectBackoffMs = defaultReconnectBaseMs
	reconnectAttempt = 0
	connectWebSocket()
}

func connectWebSocket() {
	if !reconnectEnabled {
		return
	}
	if socketLive(ws) {
		return
	}
	if !ws.IsUndefined() && !ws.IsNull() {
		discardSocket(ws)
	}
	reportConnectionStatus(false, "Connecting…")
	ws = js.Global().Get("WebSocket").New(configuredWsURL, []interface{}{"adc-stream"})
	ws.Set("binaryType", "arraybuffer")
	ws.Set("onopen", onOpen)
	ws.Set("onmessage", onMsg)
	ws.Set("onerror", onErr)
	ws.Set("onclose", onClose)
}

func handleDisconnect(detail string) {
	stopPingLoop()
	if socketReady() {
		return
	}
	reportConnectionStatus(false, detail)
	scheduleReconnect()
}

func scheduleReconnect() {
	if !reconnectEnabled {
		return
	}
	if socketLive(ws) {
		return
	}
	if !reconnectTimerID.IsUndefined() && !reconnectTimerID.IsNull() {
		return
	}
	maxMs := reconnectMaxMs()
	delayMs := reconnectBackoffMs
	if delayMs > maxMs {
		delayMs = maxMs
	}
	reconnectAttempt++
	logf("LabSoft WASM: reconnect in %d ms (attempt %d)", delayMs, reconnectAttempt)
	reconnectTimerID = js.Global().Call("setTimeout", reconnectTimerFn, delayMs)
	next := reconnectBackoffMs * 2
	if next > maxMs {
		next = maxMs
	}
	reconnectBackoffMs = next
}

func joinStreamAfterConnect() {
	// Subscribe without changing server capture rate; JS syncs from STATUS first.
	_ = sendCtrl(ctrlStart, 0, 0, 0)
}

func resumeAcquisitionAfterConnect() {
	if currentSampleRate == 0 || currentSampleCount == 0 {
		stopPingLoop()
		return
	}
	flags := uint32(ctrlFlagWantACK)
	markCtrlSent()
	_ = sendCtrl(ctrlSet, currentSampleRate, currentSampleCount, flags)
	_ = sendCtrl(ctrlStart, 0, 0, 0)
	startPingLoop()
}

func reportConnectionStatus(connected bool, detail string) {
	detailVal := detail
	if detailVal == "" {
		if connected {
			detailVal = "Connected"
		} else {
			detailVal = "Disconnected"
		}
	}
	ingest := js.Global().Get("ingestConnectionStatus")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(js.ValueOf(connected), detailVal, js.ValueOf(reconnectAttempt))
	}
}

func socketReady() bool {
	if ws.IsUndefined() || ws.IsNull() {
		return false
	}
	return ws.Get("readyState").Int() == 1
}

func syncAcquisitionFromJS() (rate, count uint32, ok bool) {
	rate = getUint32Config("LABSOFT_SET_RATE", 0)
	count = getUint32Config("LABSOFT_SET_COUNT", 0)
	if rate == 0 || count == 0 {
		rate = getUint32Config("LABSOFT_SAMPLE_RATE", 0)
		count = getUint32Config("LABSOFT_SAMPLE_COUNT", 0)
	}
	if rate > 0 && count > 0 {
		currentSampleRate = rate
		currentSampleCount = count
		return rate, count, true
	}
	if currentSampleRate > 0 && currentSampleCount > 0 {
		return currentSampleRate, currentSampleCount, true
	}
	return 0, 0, false
}

func startPingLoop() {
	if _, _, ok := syncAcquisitionFromJS(); !ok {
		stopPingLoop()
		return
	}
	intervalMs := getUint32Config("LABSOFT_PING_INTERVAL_MS", defaultPingIntervalMs)
	if intervalMs < 500 {
		intervalMs = defaultPingIntervalMs
	}
	stopPingLoop()
	if pingProbeFn.IsUndefined() {
		pingProbeFn = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
			sendPingProbe()
			return nil
		})
	}
	pingIntervalID = js.Global().Call("setInterval", pingProbeFn, intervalMs)
	sendPingProbe()
}

func stopPingLoop() {
	if !pingIntervalID.IsUndefined() && !pingIntervalID.IsNull() {
		js.Global().Call("clearInterval", pingIntervalID)
		pingIntervalID = js.Undefined()
	}
}

func sendPingProbe() {
	if !socketReady() {
		return
	}
	if _, _, ok := syncAcquisitionFromJS(); !ok {
		return
	}
	pendingPingMs = performanceNowMs()
	// STATUS-only probe: rate 0, count 0, WANT_ACK. The server answers with a STATUS and changes
	// nothing. Re-sending the page's rate/count with every ping made several open pages overwrite
	// each other's rate (the capture rate flipped, the time base stretched and the trace shook).
	// The rate is sent only when the user changes it, on (re)connect, or by LABSOFT_setAcquisition.
	_ = sendCtrl(ctrlSet, 0, 0, ctrlFlagWantACK)
}

func reportLivePing(rttMs float64, live bool) {
	if rttMs > 0 {
		lastLivePingMs = rttMs
		rtt10k := uint32(rttMs*10000 + 0.5)
		_ = sendCtrl(ctrlRtt, rtt10k, 0, 0)
	}
	ping := js.Global().Get("Object").New()
	ping.Set("rttMs", rttMs)
	ping.Set("live", live)
	if lastLivePingMs > 0 && rttMs <= 0 {
		ping.Set("rttMs", lastLivePingMs)
		ping.Set("live", false)
	}
	ingest := js.Global().Get("ingestLivePing")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(ping)
	}
}

func reportWsRxTotal(n int) {
	if n <= 0 {
		return
	}
	ingest := js.Global().Get("ingestWsRxTotal")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(n)
	}
}

func routeWebSocketMessage(data js.Value) {
	buf := arrayBufferToBytes(data)
	if len(buf) < 4 {
		return
	}
	reportWsRxTotal(len(buf))

	magic := binary.BigEndian.Uint32(buf[0:4])
	switch magic {
	case ctrlMagic:
		if len(buf) >= statusFrameSize {
			opcode := binary.BigEndian.Uint16(buf[6:8])
			if opcode == ctrlStatusOpcode {
				emitServerStatus(buf)
				return
			}
		}
	case dataMagic:
		if len(buf) < 16 {
			return
		}
		count := binary.BigEndian.Uint32(buf[8:12])
		samplesEnd := 16 + int(count)*4
		if len(buf) >= samplesEnd+trailerFrameSize {
			trailerOff := samplesEnd
			if binary.BigEndian.Uint32(buf[trailerOff:trailerOff+4]) == trailerMagic {
				emitPacketMetrics(buf, trailerOff)
			}
		}
		invokeIngestFrame(data)
	default:
		// Ignore unknown magics safely.
	}
}

func emitServerStatus(buf []byte) {
	nowMs := performanceNowMs()
	rttMs := 0.0
	if pendingPingMs > 0 && nowMs >= pendingPingMs {
		rttMs = nowMs - pendingPingMs
		pendingPingMs = 0
	} else if lastCtrlSentMs > 0 && nowMs >= lastCtrlSentMs {
		rttMs = nowMs - lastCtrlSentMs
	}

	status := js.Global().Get("Object").New()
	status.Set("appliedRate", binary.BigEndian.Uint32(buf[8:12]))
	status.Set("appliedCount", binary.BigEndian.Uint32(buf[12:16]))
	status.Set("flags", binary.BigEndian.Uint32(buf[16:20]))
	status.Set("seq", binary.BigEndian.Uint32(buf[20:24]))
	status.Set("drops", binary.BigEndian.Uint32(buf[24:28]))
	status.Set("overruns", binary.BigEndian.Uint32(buf[28:32]))
	status.Set("vrefMv", binary.BigEndian.Uint32(buf[32:36]))
	status.Set("maxRate", binary.BigEndian.Uint32(buf[36:40]))
	status.Set("maxSamps", binary.BigEndian.Uint32(buf[40:44]))
	features := binary.BigEndian.Uint32(buf[44:48])
	status.Set("features", features)
	status.Set("rttMs", rttMs)
	if len(buf) >= statusFrameRNDISSize && features&wsFeatRNDIS != 0 {
		status.Set("rndisTxBps", binary.BigEndian.Uint32(buf[56:60]))
		status.Set("rndisRxBps", binary.BigEndian.Uint32(buf[60:64]))
	}
	if len(buf) >= statusFrameFrontendSize && features&wsFeatFrontend != 0 {
		status.Set("frontend", binary.BigEndian.Uint32(buf[64:68]))
	}
	if len(buf) >= statusFrameSpiClockSize && features&wsFeatSpiClock != 0 {
		status.Set("spiHz", binary.BigEndian.Uint32(buf[68:72]))
	}

	ingest := js.Global().Get("ingestServerStatus")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(status)
	}
	reportLivePing(rttMs, rttMs > 0)
}

func emitPacketMetrics(buf []byte, trailerOff int) {
	metrics := js.Global().Get("Object").New()
	metrics.Set("seq", binary.BigEndian.Uint32(buf[trailerOff+4:trailerOff+8]))
	metrics.Set("drops", binary.BigEndian.Uint32(buf[trailerOff+8:trailerOff+12]))
	metrics.Set("overruns", binary.BigEndian.Uint32(buf[trailerOff+12:trailerOff+16]))
	metrics.Set("flags", binary.BigEndian.Uint32(buf[trailerOff+16:trailerOff+20]))
	metrics.Set("periodNs", binary.BigEndian.Uint32(buf[trailerOff+20:trailerOff+24]))
	metrics.Set("vrefMv", binary.BigEndian.Uint32(buf[trailerOff+24:trailerOff+28]))

	ingest := js.Global().Get("ingestPacketMetrics")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(metrics)
	}
}

func invokeIngestFrame(data js.Value) {
	ingest := js.Global().Get("ingestWebSocketFrame")
	if ingest.Type() == js.TypeFunction {
		ingest.Invoke(data)
	}
}

func arrayBufferToBytes(data js.Value) []byte {
	u8 := js.Global().Get("Uint8Array").New(data)
	n := u8.Get("byteLength").Int()
	if n <= 0 {
		return nil
	}
	buf := make([]byte, n)
	js.CopyBytesToGo(buf, u8)
	return buf
}

func markCtrlSent() {
	lastCtrlSentMs = performanceNowMs()
}

func performanceNowMs() float64 {
	perf := js.Global().Get("performance")
	if perf.IsUndefined() || perf.IsNull() {
		return 0
	}
	return perf.Call("now").Float()
}

func sendCtrl(opcode uint16, sampleRate, sampleCount, flags uint32) error {
	if !socketReady() {
		return fmt.Errorf("socket not open")
	}
	buf := make([]byte, 20)
	binary.BigEndian.PutUint32(buf[0:4], ctrlMagic)
	binary.BigEndian.PutUint16(buf[4:6], ctrlVersion)
	binary.BigEndian.PutUint16(buf[6:8], opcode)
	binary.BigEndian.PutUint32(buf[8:12], sampleRate)
	binary.BigEndian.PutUint32(buf[12:16], sampleCount)
	binary.BigEndian.PutUint32(buf[16:20], flags)

	u8 := js.Global().Get("Uint8Array").New(len(buf))
	js.CopyBytesToJS(u8, buf)
	ws.Call("send", u8)
	return nil
}

func getStringConfig(key, fallback string) string {
	val := js.Global().Get(key)
	if val.Type() == js.TypeString {
		s := val.String()
		if s != "" {
			return s
		}
	}
	return fallback
}

func getUint32Config(key string, fallback uint32) uint32 {
	val := js.Global().Get(key)
	if val.Type() == js.TypeNumber {
		v := val.Int()
		if v > 0 {
			return uint32(v)
		}
	}
	return fallback
}

func logf(format string, args ...interface{}) {
	msg := fmt.Sprintf(format, args...)
	js.Global().Get("console").Call("log", msg)
}
