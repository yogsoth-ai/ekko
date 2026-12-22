package chat

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"testing"
)

func TestMemberSessionLifecycle(t *testing.T) {
	db := openTestChannel(t, t.TempDir(), true)
	token, err := Join(db, "Ada")
	if err != nil {
		t.Fatal(err)
	}
	if raw, err := hex.DecodeString(token); err != nil || len(raw) != 32 {
		t.Fatal("expected a 32-byte hex token")
	}
	if duplicate, err := Join(db, "Ada"); err == nil || duplicate != "" {
		t.Fatal("duplicate active name was accepted")
	}
	other, err := Join(db, "ada")
	if err != nil {
		t.Fatal(err)
	}

	id := fmt.Sprintf("%x", sha256.Sum256([]byte(token)))
	members, err := Members(db)
	if err != nil || len(members) != 2 {
		t.Fatalf("members = %v, err = %v", members, err)
	}
	if members[0] != (Member{Name: "Ada", ID: id}) || members[1].ID != sessionID(other) {
		t.Fatalf("unexpected public identities: %v", members)
	}
	if err := Leave(db, id); err == nil {
		t.Fatal("public member ID was accepted as a private token")
	}
	if _, err := db.Exec(`INSERT INTO messages (author, stamp, body, receipt, digest)
		VALUES (?, ?, 'hello', 'receipt', 'digest')`, id, nowStamp()); err != nil {
		t.Fatal(err)
	}
	if err := Leave(db, token); err != nil {
		t.Fatal(err)
	}
	replacement, err := Join(db, "Ada")
	if err != nil || replacement == token {
		t.Fatalf("failed to create an independent session: %v", err)
	}
	if err := Leave(db, token); err == nil {
		t.Fatal("left twice with the same token")
	}
	members, err = Members(db)
	if err != nil || len(members) != 2 || members[0].ID != sessionID(replacement) || members[1].ID != sessionID(other) {
		t.Fatalf("unexpected members after rejoin: %v, err = %v", members, err)
	}
	var author string
	err = db.QueryRow(`SELECT agents.id FROM messages JOIN agents ON messages.author = agents.id
		WHERE agents.active = 0 AND agents.name = 'Ada'`).Scan(&author)
	if err != nil || author != id {
		t.Fatalf("original author lost: %q, err = %v", author, err)
	}
}

func TestMemberNameSyntax(t *testing.T) {
	db := openTestChannel(t, t.TempDir(), true)
	for _, name := range []string{"", "@", "a@b", "a b", "a\tb", "a\u3000b", "\x00", "\u0080", "\xff"} {
		if token, err := Join(db, name); err == nil || token != "" {
			t.Errorf("accepted invalid name %q", name)
		}
	}
	for _, name := range []string{"李.四", "a+b", "O'Neil", "-β", "e\u0301", "é"} {
		if _, err := Join(db, name); err != nil {
			t.Errorf("rejected valid name %q: %v", name, err)
		}
	}
}
