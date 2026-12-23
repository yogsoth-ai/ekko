package main

import (
	"encoding/json"
	"fmt"
	"io"
	"strings"

	"github.com/yogsoth-ai/ekko/internal/chat"
)

type output struct {
	w       io.Writer
	asJSON  bool
	session string // Only a newly issued token may appear in output.
}

func (o *output) joined(token string) error {
	o.session = token
	if o.asJSON {
		return nil // Emit one object with the page or the sync error.
	}
	_, err := fmt.Fprintln(o.w, "session:", token)
	return err
}

func (o output) report(stderr io.Writer, err error) {
	if o.asJSON {
		err = json.NewEncoder(o.w).Encode(struct {
			Session string `json:"session,omitempty"`
			Error   string `json:"error"`
		}{o.session, err.Error()})
		if err == nil {
			return
		}
	}
	fmt.Fprintln(stderr, "ekko:", err)
}

func (o output) result(value any, text string) error {
	if o.asJSON {
		return json.NewEncoder(o.w).Encode(value)
	}
	_, err := fmt.Fprintln(o.w, text)
	return err
}

func (o output) ok(text string, err error) error {
	if err != nil {
		return err
	}
	return o.result(map[string]bool{"ok": true}, text)
}

func (o output) members(members []chat.Member, err error) error {
	if err != nil {
		return err
	}
	if members == nil {
		members = []chat.Member{}
	}
	if o.asJSON {
		return json.NewEncoder(o.w).Encode(map[string][]chat.Member{"members": members})
	}
	if len(members) == 0 {
		_, err = fmt.Fprintln(o.w, "No members")
		return err
	}
	for _, m := range members {
		if _, err := fmt.Fprintf(o.w, "%s\t%s\n", m.Name, m.ID); err != nil {
			return err
		}
	}
	return nil
}

func (o output) page(page chat.Page, err error) error {
	if err != nil {
		return err
	}
	if o.asJSON {
		if page.Messages == nil {
			page.Messages = []chat.Message{}
		}
		return json.NewEncoder(o.w).Encode(struct {
			Session string `json:"session,omitempty"`
			chat.Page
		}{o.session, page})
	}

	var b strings.Builder
	fmt.Fprintln(&b, "snapshot:", page.Snapshot)
	section := ""
	for _, m := range page.Messages {
		if m.Section != section {
			section = m.Section
			switch section {
			case "mentions":
				b.WriteString("\n=== UNREAD MENTIONS ===\n")
			case "window":
				b.WriteString("\n=== LATEST 32 MESSAGES ===\n")
			case "history":
				b.WriteString("\n=== HISTORY ===\n")
			}
		}
		if m.More || m.Part > 1 {
			fmt.Fprintf(&b, "message %d, part %d", m.ID, m.Part)
			if m.More {
				b.WriteString(" (continued)")
			}
			b.WriteByte('\n')
		}
		fmt.Fprintf(&b, "[%s] [%s]: %s\n", m.Time, m.Name, m.Body)
	}
	if page.Next != "" {
		fmt.Fprintln(&b, "next:", page.Next)
	}
	if page.Receipt != "" {
		fmt.Fprintln(&b, "receipt:", page.Receipt)
	}
	_, err = io.WriteString(o.w, b.String())
	return err
}
