// fg_server: WebSocket gateway for the LABSoft v2 function generator.
//
// It starts the C helper (rpi_fg), which drives the AD9833, and relays between the
// browser and the helper:
//
//	browser  --JSON over WebSocket-->  fg_server  --one text line on stdin-->   rpi_fg
//	browser  <--JSON over WebSocket--  fg_server  <--one text line on stdout--  rpi_fg
//
// Browser -> server (FunctionGenerator.js):
//
//	{"cmd":"fg.getState",     "channel":0}
//	{"cmd":"fg.run",          "channel":0}
//	{"cmd":"fg.stop",         "channel":0}
//	{"cmd":"fg.setFrequency", "channel":0, "frequency":1000}
//	{"cmd":"fg.setPeriod",    "channel":0, "period":0.001}
//	{"cmd":"fg.setWaveType",  "channel":0, "waveType":"sine|triangle|square|dc"}
//	{"cmd":"fg.setPhase",     "channel":0, "phase":90}
//
// Server -> browser (sent to every client whenever the state changes):
//
//	{"type":"fg.state","channel":0,"enabled":true,"waveType":"sine","frequency":1000,"actualFrequency":999.961048,"period":0.001,"phase":0}
//	{"type":"fg.error","channel":0,"message":"..."}
package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
)

// The Lab in a Box function generator board has one AD9833, so one channel.
const channelCount = 1

type clientMsg struct {
	Cmd       string   `json:"cmd"`
	Channel   int      `json:"channel"`
	Frequency *float64 `json:"frequency"`
	Period    *float64 `json:"period"`
	WaveType  string   `json:"waveType"`
	Phase     *float64 `json:"phase"`
}

type stateMsg struct {
	Type      string  `json:"type"`
	Channel   int     `json:"channel"`
	Enabled   bool    `json:"enabled"`
	WaveType  string  `json:"waveType"`
	Frequency float64 `json:"frequency"`
	Actual    float64 `json:"actualFrequency"` // what the AD9833 tuning word really gives
	Period    float64 `json:"period"`
	Phase     float64 `json:"phase"`
}

type errorMsg struct {
	Type    string `json:"type"`
	Channel int    `json:"channel"`
	Message string `json:"message"`
}

type client struct {
	conn *websocket.Conn
	mu   sync.Mutex // gorilla/websocket allows one writer at a time
}

func (c *client) send(data []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return c.conn.WriteMessage(websocket.TextMessage, data)
}

type server struct {
	helperIn io.Writer
	inMu     sync.Mutex

	clientsMu sync.Mutex
	clients   map[*client]struct{}

	stateMu   sync.Mutex
	lastState []byte // last fg.state JSON, sent to new clients
}

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

var validWaves = map[string]bool{"sine": true, "triangle": true, "square": true, "dc": true}

func (s *server) toHelper(line string) error {
	s.inMu.Lock()
	defer s.inMu.Unlock()
	_, err := io.WriteString(s.helperIn, line+"\n")
	return err
}

func (s *server) broadcast(data []byte) {
	s.clientsMu.Lock()
	defer s.clientsMu.Unlock()
	for c := range s.clients {
		if err := c.send(data); err != nil {
			c.conn.Close()
			delete(s.clients, c)
		}
	}
}

// parseState turns "STATE enabled=1 wave=sine freq=1000.0 phase=0.0" into JSON.
func parseState(line string) ([]byte, error) {
	st := stateMsg{Type: "fg.state", Channel: 0}
	for _, f := range strings.Fields(strings.TrimPrefix(line, "STATE")) {
		k, v, ok := strings.Cut(f, "=")
		if !ok {
			continue
		}
		switch k {
		case "enabled":
			st.Enabled = v == "1"
		case "wave":
			st.WaveType = v
		case "freq":
			x, err := strconv.ParseFloat(v, 64)
			if err != nil {
				return nil, err
			}
			st.Frequency = x
		case "actual":
			x, err := strconv.ParseFloat(v, 64)
			if err != nil {
				return nil, err
			}
			st.Actual = x
		case "phase":
			x, err := strconv.ParseFloat(v, 64)
			if err != nil {
				return nil, err
			}
			st.Phase = x
		}
	}
	if st.Frequency <= 0 || !validWaves[st.WaveType] {
		return nil, fmt.Errorf("bad state line %q", line)
	}
	st.Period = 1 / st.Frequency
	return json.Marshal(st)
}

// readHelper forwards every line the C helper prints.
func (s *server) readHelper(r io.Reader) {
	sc := bufio.NewScanner(r)
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "STATE"):
			data, err := parseState(line)
			if err != nil {
				log.Println("helper:", err)
				continue
			}
			s.stateMu.Lock()
			s.lastState = data
			s.stateMu.Unlock()
			s.broadcast(data)
		case strings.HasPrefix(line, "ERR"):
			msg := strings.TrimSpace(strings.TrimPrefix(line, "ERR"))
			log.Println("helper error:", msg)
			data, _ := json.Marshal(errorMsg{Type: "fg.error", Channel: 0, Message: msg})
			s.broadcast(data)
		default:
			log.Println("helper:", line)
		}
	}
}

func finite(p *float64) (float64, bool) {
	if p == nil || math.IsNaN(*p) || math.IsInf(*p, 0) {
		return 0, false
	}
	return *p, true
}

// helperLine converts a browser command into a helper command. Only validated numbers
// and whitelisted names are ever placed in the line.
func helperLine(m *clientMsg) (string, error) {
	if m.Channel < 0 || m.Channel >= channelCount {
		return "", fmt.Errorf("channel %d does not exist (this board has %d)", m.Channel, channelCount)
	}
	switch m.Cmd {
	case "fg.getState":
		return "GET", nil
	case "fg.run":
		return "RUN", nil
	case "fg.stop":
		return "STOP", nil
	case "fg.setFrequency":
		v, ok := finite(m.Frequency)
		if !ok {
			return "", fmt.Errorf("fg.setFrequency needs a numeric frequency")
		}
		return "FREQ " + strconv.FormatFloat(v, 'f', 6, 64), nil
	case "fg.setPeriod":
		v, ok := finite(m.Period)
		if !ok {
			return "", fmt.Errorf("fg.setPeriod needs a numeric period")
		}
		return "PERIOD " + strconv.FormatFloat(v, 'g', 12, 64), nil
	case "fg.setWaveType":
		if !validWaves[m.WaveType] {
			return "", fmt.Errorf("unknown waveType %q", m.WaveType)
		}
		return "WAVE " + m.WaveType, nil
	case "fg.setPhase":
		v, ok := finite(m.Phase)
		if !ok {
			return "", fmt.Errorf("fg.setPhase needs a numeric phase")
		}
		return "PHASE " + strconv.FormatFloat(v, 'f', 3, 64), nil
	}
	return "", fmt.Errorf("unknown cmd %q", m.Cmd)
}

func (s *server) handleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Println("upgrade:", err)
		return
	}
	c := &client{conn: conn}

	s.clientsMu.Lock()
	s.clients[c] = struct{}{}
	s.clientsMu.Unlock()
	log.Println("client connected:", r.RemoteAddr)

	defer func() {
		s.clientsMu.Lock()
		delete(s.clients, c)
		s.clientsMu.Unlock()
		conn.Close()
		log.Println("client disconnected:", r.RemoteAddr)
	}()

	s.stateMu.Lock()
	last := s.lastState
	s.stateMu.Unlock()
	if last != nil {
		c.send(last)
	}

	conn.SetReadLimit(4096)
	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		var m clientMsg
		if err := json.Unmarshal(data, &m); err != nil {
			s.replyError(c, "bad JSON")
			continue
		}
		line, err := helperLine(&m)
		if err != nil {
			s.replyError(c, err.Error())
			continue
		}
		if err := s.toHelper(line); err != nil {
			s.replyError(c, "hardware helper is not running")
			return
		}
	}
}

func (s *server) replyError(c *client, msg string) {
	data, _ := json.Marshal(errorMsg{Type: "fg.error", Channel: 0, Message: msg})
	c.send(data)
}

func main() {
	addr := flag.String("addr", ":8081", "WebSocket listen address")
	helper := flag.String("helper", "./rpi_fg", "path of the C hardware helper")
	freq := flag.Float64("f", 1000, "startup frequency passed to the helper (Hz)")
	flag.Parse()

	cmd := exec.Command(*helper, append([]string{"-f", strconv.FormatFloat(*freq, 'f', -1, 64)}, flag.Args()...)...)
	cmd.Stderr = os.Stderr
	stdin, err := cmd.StdinPipe()
	if err != nil {
		log.Fatal("stdin pipe:", err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		log.Fatal("stdout pipe:", err)
	}
	if err := cmd.Start(); err != nil {
		log.Fatalf("cannot start %s: %v", *helper, err)
	}

	s := &server{helperIn: stdin, clients: map[*client]struct{}{}}
	go s.readHelper(stdout)

	// If the helper dies the output state is unknown, so stop instead of pretending.
	helperDone := make(chan error, 1)
	go func() { helperDone <- cmd.Wait() }()

	http.HandleFunc("/ws", s.handleWS)
	srv := &http.Server{Addr: *addr}
	go func() {
		log.Printf("function generator WebSocket server on %s/ws (helper %s)", *addr, *helper)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal("ListenAndServe: ", err)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	select {
	case <-sig:
		log.Println("shutting down")
	case err := <-helperDone:
		log.Println("hardware helper exited:", err)
		os.Exit(1)
	}

	// Closing the helper's stdin makes it put the AD9833 in RESET and exit.
	s.toHelper("QUIT")
	stdin.Close()
	select {
	case <-helperDone:
	case <-time.After(2 * time.Second):
		cmd.Process.Kill()
	}
	srv.Close()
}
