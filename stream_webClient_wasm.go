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

	ch1 := make([]float32, int(sampleCount))
	ch2 := make([]float32, int(sampleCount))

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

		u8 := js.Global().Get("Uint8Array").New(data)
		buf := make([]byte, u8.Get("byteLength").Int())
		js.CopyBytesToGo(buf, u8)

		processBatch(buf, ch1, ch2)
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

func processBatch(msg []byte, ch1, ch2 []float32) {
	if len(msg) < 16 {
		return
	}
	if binary.BigEndian.Uint32(msg[0:4]) != dataMagic {
		return
	}
	count := binary.BigEndian.Uint32(msg[8:12])
	need := 16 + int(count)*4
	if need > len(msg) {
		return
	}

	limit := int(count)
	maxSamples := len(ch1)
	if limit > maxSamples {
		limit = maxSamples
	}
	if limit <= 0 {
		return
	}
	const adcToVolts = float32(adcVref) / float32(adcMax)
	for i := 0; i < limit; i++ {
		raw := binary.BigEndian.Uint32(msg[16+i*4 : 16+(i+1)*4])
		adc1 := (raw >> 18) & 0x0FFF
		adc2 := ((raw & 0xFFFF) >> 2) & 0x0FFF
		ch1[i] = float32(adc1) * adcToVolts
		ch2[i] = float32(adc2) * adcToVolts
	}

	plot := js.Global().Get("plotSamples")
	if plot.Type() != js.TypeFunction {
		return
	}

	arr1 := js.Global().Get("Array").New(limit)
	arr2 := js.Global().Get("Array").New(limit)
	for i := 0; i < limit; i++ {
		arr1.SetIndex(i, float64(ch1[i]))
		arr2.SetIndex(i, float64(ch2[i]))
	}
	plot.Invoke(arr1, arr2)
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
