package chat

import (
	"database/sql"
	"strings"
	"testing"
	"unicode/utf8"
)

func member(t *testing.T, db *sql.DB, name string) string {
	t.Helper()
	session, err := Join(db, name)
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func syncPage(t *testing.T, db *sql.DB, s string) Page {
	t.Helper()
	p, err := Sync(db, s)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestInterruptedMentionRequiresFullWindow(t *testing.T) {
	db := openTestChannel(t, t.TempDir(), true)
	a, b := member(t, db, "甲"), member(t, db, "乙")
	body := "@乙 " + strings.Repeat("雪", pageBytes/3) + "\r\n\x00"
	if _, err := Say(db, a, syncPage(t, db, a).Receipt, body, nil); err != nil {
		t.Fatal(err)
	}
	p := syncPage(t, db, b)
	if p.Next == "" || p.Receipt != "" || p.Messages[0].Section != "mentions" {
		t.Fatal("expected partial mention")
	}
	if _, err := Say(db, b, p.Next, "early", nil); err == nil {
		t.Fatal("continuation was accepted as a receipt")
	}
	if _, err := Read(db, b, p.Next, 0, 1); err == nil {
		t.Fatal("premature history")
	}
	old := p.Next
	p = syncPage(t, db, b)
	if _, err := Next(db, b, old); err == nil {
		t.Fatal("old cursor survived sync")
	}
	if _, err := Next(db, a, p.Next); err == nil {
		t.Fatal("another user advanced this cursor")
	}
	got := map[string]string{}
	for n := 0; n < 6; n++ {
		for _, m := range p.Messages {
			if !utf8.ValidString(m.Body) {
				t.Fatal("split codepoint")
			}
			got[m.Section] += m.Body
		}
		if p.Next == "" {
			break
		}
		if p.Receipt != "" {
			t.Fatal("received receipt too early")
		}
		var err error
		p, err = Next(db, b, p.Next)
		if err != nil {
			t.Fatal(err)
		}
	}
	if got["mentions"] != body || got["window"] != body {
		t.Fatal("incomplete round trip")
	}
	if err := Ack(db, b, p.Receipt); err != nil {
		t.Fatal(err)
	}
	if err := Ack(db, b, p.Receipt); err == nil {
		t.Fatal("receipt reused")
	}
}

func TestSnapshotAndLateMention(t *testing.T) {
	db := openTestChannel(t, t.TempDir(), true)
	a, b := member(t, db, "Alice"), member(t, db, "Bob")
	send := func(body string, targets []string) {
		t.Helper()
		if _, err := Say(db, a, syncPage(t, db, a).Receipt, body, targets); err != nil {
			t.Fatal(err)
		}
	}
	send("first", nil)
	p := syncPage(t, db, b)
	send("second", []string{"Bob", "Bob"})
	hist, err := Read(db, b, p.Receipt, 0, 0)
	if err != nil || len(hist.Messages) != 1 || hist.Messages[0].Body != "first" || hist.Messages[0].Offset != 0 {
		t.Fatal("snapshot drifted", err)
	}
	if _, err = Say(db, b, p.Receipt, "@missing", nil); err == nil {
		t.Fatal("unknown recipient accepted")
	}
	if _, err = Say(db, b, p.Receipt, "@missing", []string{}); err != nil {
		t.Fatal(err)
	}
	p = syncPage(t, db, b)
	if len(p.Messages) != 4 || p.Messages[0].Section != "mentions" || p.Messages[0].Body != "second" {
		t.Fatal("new mention lost or duplicated")
	}
	if err = Leave(db, b); err != nil {
		t.Fatal(err)
	}
	replacement := member(t, db, "Bob")
	if msgs := syncPage(t, db, replacement).Messages; len(msgs) != 3 || msgs[0].Section != "window" {
		t.Fatal("inherited old identity's notifications")
	}
}

func TestProseMentions(t *testing.T) {
	body := "hi @甲， @Bob. me@example.org `@internal`\n```python\n@decorator\n```"
	if names := strings.Join(detectMentions(body), ","); names != "甲,Bob" {
		t.Fatalf("detected %q", names)
	}
}
