//go:build js && wasm
// +build js,wasm

// To build and compile (Power Shell)
// $env:GOOS="js"
// $env:GOARCH="wasm"
// go build -o stream_webClient.wasm

// Build and Compile CMD
// CMD
// F:
// cd F:\Lenovo Slim 5i Pro - Jhaycee\USC MS CPE-A1\LABSoft\[WebGL]\websocket\test
// set GOOS=js
// set GOARCH=wasm
// go build -o stream_webClient.wasm stream_webClient_wasm.go

// cd C:\Users\eisse\OneDrive\Desktop\USC\USC MS CPE-A1\LABSoft\[WebGL]\websocket\test

package main

import (
	"encoding/binary"
	"fmt"
	"syscall/js"
)

const (
	dataMagic   = 0x41444353 // 'ADCS'
	ctrlMagic   = 0x41444343 // 'ADCC'
	ctrlVersion = 1

	ctrlStart = 1
	ctrlSet   = 3

	adcVref = 5.0
	adcMax  = 4096
)

var (
	ws      js.Value
	onOpen  js.Func
	onMsg   js.Func
	onErr   js.Func
	onClose js.Func
)

func main() {
	wsURL := getStringConfig("LABSOFT_WS_URL", "ws://lab2pi0host.local:8080/ws")
	sampleCount := getUint32Config("LABSOFT_SAMPLE_COUNT", 2000)
	targetFps := getUint32Config("LABSOFT_TARGET_FPS", 30)
	sampleRate := sampleCount * targetFps
	if rateOverride := getUint32Config("LABSOFT_SAMPLE_RATE", 0); rateOverride > 0 {
		sampleRate = rateOverride
	}

	logf("LabSoft WASM: ws=%s sampleCount=%d sampleRate=%d", wsURL, sampleCount, sampleRate)

	ws = js.Global().Get("WebSocket").New(wsURL, []interface{}{"adc-stream"})
	ws.Set("binaryType", "arraybuffer")

	onOpen = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		_ = sendCtrl(ctrlSet, sampleRate, sampleCount, 0)
		_ = sendCtrl(ctrlStart, 0, 0, 0)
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

		ingest := js.Global().Get("ingestWebSocketFrame")
		if ingest.Type() == js.TypeFunction {
			ingest.Invoke(data)
		}
		return nil
	})
	onErr = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		logf("LabSoft WASM: websocket error")
		return nil
	})
	onClose = js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		logf("LabSoft WASM: websocket closed")
		return nil
	})

	ws.Set("onopen", onOpen)
	ws.Set("onmessage", onMsg)
	ws.Set("onerror", onErr)
	ws.Set("onclose", onClose)

	select {}
}

func sendCtrl(opcode uint16, sampleRate, sampleCount, flags uint32) error {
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
