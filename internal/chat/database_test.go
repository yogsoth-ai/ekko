package chat

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func openTestChannel(t *testing.T, root string, init bool) *sql.DB {
	t.Helper()
	db, err := Open(root, init)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestChannelDiscoveryAndIsolation(t *testing.T) {
	root := filepath.Join(t.TempDir(), "project #1 + 50% & 名")
	child := filepath.Join(root, "a", "b")
	if err := os.MkdirAll(child, 0o700); err != nil {
		t.Fatal(err)
	}
	db := openTestChannel(t, root, true)
	if _, err := Join(db, "parent"); err != nil {
		t.Fatal(err)
	}
	t.Chdir(child)
	if other, err := Open(child, false); err == nil {
		other.Close()
		t.Fatal("explicit root selected an ancestor")
	}
	if _, err := os.Stat("channel"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing channel was modified: %v", err)
	}

	found := openTestChannel(t, "", false)
	members, err := Members(found)
	if err != nil || len(members) != 1 || members[0].Name != "parent" {
		t.Fatalf("ancestor members = %v, err = %v", members, err)
	}
	openTestChannel(t, "", true)
	nearest := openTestChannel(t, "", false)
	members, err = Members(nearest)
	if err != nil || len(members) != 0 {
		t.Fatalf("new channel members = %v, err = %v", members, err)
	}
}

func TestChannelReinitialization(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "channel")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	ignore := filepath.Join(dir, ".gitignore")
	if err := os.WriteFile(ignore, []byte("existing"), 0o600); err != nil {
		t.Fatal(err)
	}

	first := openTestChannel(t, root, true)
	token, err := Join(first, "agent")
	if err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(ignore)
	if err != nil || !bytes.HasPrefix(before, []byte("existing\n")) || !bytes.Contains(before, []byte("ekko.db")) {
		t.Fatalf("ignore rules = %q, err = %v", before, err)
	}
	db := openTestChannel(t, root, true)
	after, err := os.ReadFile(ignore)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("repeated init changed ignore rules: %q, err = %v", after, err)
	}
	if err := Leave(db, token); err != nil {
		t.Fatalf("session lost on repeated init: %v", err)
	}

	if db.Stats().MaxOpenConnections != 1 {
		t.Error("expected a single connection")
	}
	for pragma, want := range map[string]string{
		"journal_mode": "wal",
		"foreign_keys": "1",
		"synchronous":  "2",
	} {
		var got string
		if err := db.QueryRow("PRAGMA " + pragma).Scan(&got); err != nil || got != want {
			t.Errorf("%s = %q, want %q, err = %v", pragma, got, want, err)
		}
	}
	var timeout int
	if err := db.QueryRow("PRAGMA busy_timeout").Scan(&timeout); err != nil || timeout <= 0 {
		t.Errorf("busy_timeout = %d, err = %v", timeout, err)
	}
}

func TestChannelRejectsIncompatibleDatabases(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup string
	}{
		{"unrelated", "CREATE TABLE other (value TEXT)"},
		{"future", fmt.Sprintf("PRAGMA application_id = %d; PRAGMA user_version = 999", applicationID)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := filepath.Join(t.TempDir(), "channel")
			if err := os.Mkdir(dir, 0o700); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(dir, "ekko.db")
			db, err := sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			_, err = db.Exec(tc.setup)
			if err := errors.Join(err, db.Close()); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			for _, init := range []bool{false, true} {
				if db, err := Open(filepath.Dir(dir), init); err == nil {
					db.Close()
					t.Fatalf("accepted incompatible database with init=%v", init)
				}
			}
			after, err := os.ReadFile(path)
			if err != nil || !bytes.Equal(before, after) {
				t.Fatalf("database changed: %v", err)
			}
			if _, err := os.Stat(filepath.Join(dir, ".gitignore")); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("unexpected .gitignore: %v", err)
			}
		})
	}
}
