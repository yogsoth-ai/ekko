package main

import (
	"encoding/json"
	"errors"
	"io"
	"reflect"
	"strings"
	"testing"
)

func TestCLIOverridesAndInitAlias(t *testing.T) {
	t.Setenv("EKKO_ROOT", "old")
	t.Setenv("EKKO_SESSION", "old-session")
	var initCmd command
	if err := initCmd.parse(`C:\bin\EKKO-INIT.EXE`, []string{"--root", "new", "--json"}); err != nil {
		t.Fatal(err)
	}
	if initCmd.verb != "init" || initCmd.root != "new" || !initCmd.asJSON {
		t.Fatalf("unexpected init command: %+v", initCmd)
	}

	var read command
	if err := read.parse("ekko", []string{"--session", "new-session", "read", "receipt", "0", "4294967296"}); err != nil {
		t.Fatal(err)
	}
	if read.root != "old" || read.session != "new-session" || read.start != 0 || read.end != 4294967296 {
		t.Fatalf("unexpected read command: %+v", read)
	}
}

func TestCLISayMentionModes(t *testing.T) {
	t.Setenv("EKKO_SESSION", "session")
	const body = "  @雨 雪\r\n\t\n"
	for _, tc := range []struct {
		args    []string
		targets []string
	}{
		{[]string{body}, nil},
		{[]string{"--literal", "--stdin"}, []string{}},
		{[]string{"--to", "雨", "--to", "Zoë", body}, []string{"雨", "Zoë"}},
	} {
		var cmd command
		if err := cmd.parse("ekko", append([]string{"say", "receipt"}, tc.args...)); err != nil {
			t.Fatal(err)
		}
		got, err := cmd.say.body(strings.NewReader(body))
		if err != nil || got != body {
			t.Fatalf("args %q: got body %q, error %v", tc.args, got, err)
		}
		// A nil slice and a non-nil empty slice have different delivery semantics.
		if !reflect.DeepEqual(cmd.say.targets, tc.targets) {
			t.Fatalf("args %q: got %#v, want %#v", tc.args, cmd.say.targets, tc.targets)
		}
	}
}

func TestCLIInvalidInput(t *testing.T) {
	t.Setenv("EKKO_SESSION", "session")
	for _, args := range [][]string{
		{"read", "receipt", "2", "1"},
		{"read", "receipt", "-1", "1"},
		{"say", "receipt"},
		{"say", "receipt", "--file", "a", "--stdin"},
		{"say", "receipt", "--file", "a", "text"},
		{"say", "receipt", "--literal", "--to", "user", "text"},
		{"say", "receipt", "\xff"},
	} {
		var cmd command
		if err := cmd.parse("ekko", args); err == nil {
			t.Errorf("accepted %q", args)
		}
	}
	s := sayInput{stdin: true}
	if _, err := s.body(strings.NewReader("\xff")); err == nil {
		t.Error("accepted invalid UTF-8 on stdin")
	}
}

func TestCLIJoinPreservesSessionOnSyncFailure(t *testing.T) {
	var buf strings.Builder
	out := output{w: &buf, asJSON: true}
	if err := out.joined("private"); err != nil {
		t.Fatal(err)
	}
	out.report(io.Discard, errors.New("sync failed"))
	var result map[string]string
	if err := json.Unmarshal([]byte(buf.String()), &result); err != nil {
		t.Fatal(err)
	}
	if result["session"] != "private" || result["error"] == "" {
		t.Fatalf("incomplete join result: %v", result)
	}
}
