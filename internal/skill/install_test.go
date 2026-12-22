package skill

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestInstall(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)

	if err := Install("all"); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{".agents", ".claude", ".gemini"} {
		path := filepath.Join(home, dir, "skills", "ekko", "SKILL.md")
		got, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if len(got) == 0 || !bytes.Equal(got, instructions) {
			t.Errorf("unexpected skill at %s", path)
		}
	}
	if err := Install("codex"); err != nil {
		t.Fatalf("reinstall: %v", err)
	}

	path := filepath.Join(home, ".claude", "skills", "ekko", "SKILL.md")
	const custom = "Local instructions"
	if err := os.WriteFile(path, []byte(custom), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := Install("claude"); err == nil {
		t.Error("expected a conflict with the local skill")
	}
	got, err := os.ReadFile(path)
	if err != nil || string(got) != custom {
		t.Fatalf("local skill after conflict = %q, %v", got, err)
	}
}
