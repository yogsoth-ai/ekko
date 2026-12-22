package skill

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestInstallCompleteBundle(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	bin := filepath.Join(home, "fixture")
	if err := os.WriteFile(bin, []byte("test program"), 0755); err != nil {
		t.Fatal(err)
	}
	resources := os.DirFS("../..")
	for _, target := range []string{"all", "codex"} {
		if err := Install(target, resources, bin); err != nil {
			t.Fatal(err)
		}
	}
	program := "ekko"
	if runtime.GOOS == "windows" {
		program += ".exe"
	}
	for _, dir := range []string{".agents", ".claude", ".gemini"} {
		dest := filepath.Join(home, dir, "skills", "ekko")
		for _, file := range []string{"SKILL.md", "references/setup.md", "agents/openai.yaml", "scripts/" + program} {
			if b, err := os.ReadFile(filepath.Join(dest, file)); err != nil || len(b) == 0 {
				t.Fatalf("missing %s: %v", file, err)
			}
		}
	}
	path := filepath.Join(home, ".claude", "skills", "ekko", "SKILL.md")
	if err := os.WriteFile(path, []byte("custom"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := Install("claude", resources, bin); err == nil {
		t.Fatal("expected conflict")
	}
	if b, _ := os.ReadFile(path); string(b) != "custom" {
		t.Fatal("local edits lost")
	}
}
