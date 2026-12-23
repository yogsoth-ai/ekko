package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestEkkoCLI(t *testing.T) {
	bin := os.Getenv("EKKO_BIN")
	if bin == "" {
		t.Skip("set EKKO_BIN to a built ekko executable")
	}
	bin, err := filepath.Abs(bin)
	if err != nil {
		t.Fatal(err)
	}

	root, home, cwd := t.TempDir(), t.TempDir(), t.TempDir()
	env := []string{
		"HOME=" + home, "USERPROFILE=" + home,
		"APPDATA=" + home, "LOCALAPPDATA=" + home,
		"XDG_CONFIG_HOME=" + home, "XDG_DATA_HOME=" + home, "XDG_CACHE_HOME=" + home,
		"TMPDIR=" + home, "TEMP=" + home, "TMP=" + home,
	}
	calls := 0
	invoke := func(session, input string, args ...string) ([]byte, error) {
		t.Helper()
		if calls >= 96 {
			t.Fatal("exceeded the CLI invocation budget")
		}
		calls++
		flags := []string{"--root", root, "--json"}
		if session != "" {
			flags = append(flags, "--session", session)
		}
		cmd := exec.CommandContext(t.Context(), bin, append(flags, args...)...)
		cmd.Dir, cmd.Env = cwd, env
		cmd.Stdin = strings.NewReader(input)
		return cmd.Output()
	}
	run := func(session, input string, args ...string) []byte {
		t.Helper()
		out, err := invoke(session, input, args...)
		if exit, ok := err.(*exec.ExitError); ok {
			t.Fatalf("%s failed: %v\n%s\n%s", args[0], exit, exit.Stderr, out)
		}
		if err != nil {
			t.Fatalf("%s: %v", args[0], err)
		}
		return out
	}
	reject := func(session, input string, args ...string) {
		t.Helper()
		_, err := invoke(session, input, args...)
		if exit, ok := err.(*exec.ExitError); !ok || exit.ExitCode() <= 0 {
			t.Fatalf("%s: expected a nonzero exit, got %v", args[0], err)
		}
	}

	type message struct {
		ID      int64  `json:"id"`
		Offset  *int64 `json:"offset"`
		Name    string `json:"name"`
		Body    string `json:"body"`
		Section string `json:"section"`
		More    bool   `json:"more"`
	}
	type result struct {
		session, receipt string
		messages         []message
	}
	fetch := func(session string, args ...string) result {
		t.Helper()
		var got result
		var snapshot int64
		first := args[0]
		for {
			var page struct {
				Session  string          `json:"session"`
				Messages json.RawMessage `json:"messages"`
				Next     string          `json:"next"`
				Receipt  string          `json:"receipt"`
				Snapshot *int64          `json:"snapshot"`
			}
			if err := json.Unmarshal(run(session, "", args...), &page); err != nil {
				t.Fatalf("%s: invalid page: %v", args[0], err)
			}
			var messages []message
			if err := json.Unmarshal(page.Messages, &messages); err != nil {
				t.Fatalf("%s: missing or invalid messages: %v", args[0], err)
			}
			if page.Snapshot == nil || (args[0] == "next" && *page.Snapshot != snapshot) {
				t.Fatalf("%s: missing or changed snapshot", args[0])
			}
			snapshot = *page.Snapshot
			if args[0] == "join" {
				if page.Session == "" {
					t.Fatal("join: missing session")
				}
				got.session, session = page.Session, page.Session
			} else if page.Session != "" {
				t.Fatalf("%s disclosed a session", args[0])
			}
			got.messages = append(got.messages, messages...)
			if page.Next == "" {
				if first != "read" && page.Receipt == "" {
					t.Fatalf("%s: missing final receipt", first)
				}
				got.receipt = page.Receipt
				return got
			}
			if page.Receipt != "" {
				t.Fatalf("%s: receipt issued before the last page", args[0])
			}
			args = []string{"next", page.Next}
		}
	}

	// Track sends in chronological order. Offsets count back from the latest.
	type sentMessage struct {
		name, body string
		id         int64
	}
	var sent []sentMessage
	check := func(messages []message, section string, start, end int) {
		t.Helper()
		if len(messages) != end-start+1 {
			t.Fatalf("%s: got %d messages, want %d", section, len(messages), end-start+1)
		}
		seen := make(map[int64]bool)
		for _, m := range messages {
			if m.Section != section || m.Offset == nil || m.ID == 0 || m.More {
				t.Fatalf("expected a complete %s message, got %+v", section, m)
			}
			offset := *m.Offset
			if offset < int64(start) || offset > int64(end) || seen[offset] {
				t.Fatalf("%s: unexpected or duplicate offset %d", section, offset)
			}
			seen[offset] = true
			want := &sent[len(sent)-1-int(offset)]
			if m.Name != want.name || m.Body != want.body || (want.id != 0 && m.ID != want.id) {
				t.Fatalf("%s offset %d: got %+v, want %+v", section, offset, m, *want)
			}
			want.id = m.ID
		}
	}

	run("", "", "init")
	run("", "", "init")
	bob := fetch("", "join", "bob")
	check(bob.messages, "window", 0, -1)
	run(bob.session, "", "say", bob.receipt, "ready")
	sent = append(sent, sentMessage{name: "bob", body: "ready"})

	alice := fetch("", "join", "alice")
	if alice.session == bob.session {
		t.Fatal("join returned the same session for both agents")
	}
	check(alice.messages, "window", 0, 0)
	const code = "@bob 请检查这段代码\nfunc greet() string {\n\treturn \"你好，世界\"\n}"
	run(alice.session, code, "say", alice.receipt, "--stdin")
	run(alice.session, code, "say", alice.receipt, "--stdin")
	reject(alice.session, code+" changed", "say", alice.receipt, "--stdin")
	sent = append(sent, sentMessage{name: "alice", body: code})

	// The first sync also proves the exact retry produced just one message.
	// Move the mention just outside the 32-message window without reading as Bob.
	for i := 1; i <= 32; i++ {
		p := fetch(alice.session, "sync")
		check(p.messages, "window", 0, min(31, len(sent)-1))
		body := fmt.Sprintf("update %d", i)
		run(alice.session, "", "say", p.receipt, body)
		sent = append(sent, sentMessage{name: "alice", body: body})
	}

	unread := fetch(bob.session, "sync")
	if len(unread.messages) != 33 {
		t.Fatalf("sync: got %d messages, want one mention followed by 32 recent messages", len(unread.messages))
	}
	check(unread.messages[:1], "mentions", 32, 32)
	check(unread.messages[1:], "window", 0, 31)
	history := fetch(bob.session, "read", unread.receipt, "31", "32")
	check(history.messages, "history", 31, 32)
	run(bob.session, "", "ack", unread.receipt)
	check(fetch(bob.session, "sync").messages, "window", 0, 31)

	run(bob.session, "", "leave")
	reject(bob.session, "", "sync")
	run(alice.session, "", "leave")
}
