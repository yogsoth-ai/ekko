package main

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestProjectLauncher(t *testing.T) {
	program, launcher := "ekko", "ekko-init"
	if runtime.GOOS == "windows" {
		program += ".exe"
		launcher += ".cmd"
	}
	scripts := filepath.Join(t.TempDir(), "offline skill", "scripts")
	if err := os.MkdirAll(scripts, 0755); err != nil {
		t.Fatal(err)
	}
	copyFile := func(src, dst string) {
		t.Helper()
		data, err := os.ReadFile(src)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dst, data, 0755); err != nil {
			t.Fatal(err)
		}
	}
	files := []string{launcher}
	if runtime.GOOS == "windows" {
		files = append(files, "ekko-init.ps1")
	}
	for _, name := range files {
		copyFile(filepath.Join("skills", "ekko", "scripts", name), filepath.Join(scripts, name))
	}
	bin := os.Getenv("EKKO_BIN")
	if bin == "" {
		bin = filepath.Join(t.TempDir(), program)
		if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
			t.Fatalf("build: %v %s", err, out)
		}
	}
	copyFile(bin, filepath.Join(scripts, program))
	cwd := t.TempDir()
	project := filepath.Join(cwd, "project with spaces")
	channel := filepath.Join(project, "channel")
	local := filepath.Join(channel, program)
	t.Setenv("EKKO_ROOT", filepath.Join(cwd, "other"))
	run := func(args ...string) ([]byte, error) {
		cmd := exec.Command(filepath.Join(scripts, launcher), args...)
		if runtime.GOOS == "windows" {
			cmd = exec.Command("cmd.exe", append([]string{"/d", "/c", "call", filepath.Join(scripts, launcher)}, args...)...)
		}
		cmd.Dir = cwd
		return cmd.Output()
	}
	initProject := func(args ...string) {
		t.Helper()
		out, err := run(args...)
		if err != nil || strings.TrimSpace(string(out)) != "{\"ok\":true}" {
			t.Fatalf("init: %v %s", err, out)
		}
	}
	initProject("--json", "--root", project)
	for _, name := range []string{program, "ekko.db", ".gitignore"} {
		if _, err := os.Stat(filepath.Join(channel, name)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(filepath.Join(cwd, "other", "channel")); !os.IsNotExist(err) {
		t.Fatal("ignored explicit root")
	}
	before, err := os.ReadFile(filepath.Join(channel, ".gitignore"))
	if err != nil || !bytes.Contains(before, []byte("/"+program+"\n")) {
		t.Fatalf("ignore: %s %v", before, err)
	}
	if out, err := exec.Command(local, "--root", project, "join", "Vega").CombinedOutput(); err != nil {
		t.Fatalf("join: %v %s", err, out)
	}
	t.Setenv("EKKO_ROOT", project)
	initProject("--json")
	if err := os.Remove(local); err != nil {
		t.Fatal(err)
	}
	initProject("--root", project, "--json")
	after, err := os.ReadFile(filepath.Join(channel, ".gitignore"))
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("changed ignore rules: %q %v", after, err)
	}
	if out, err := exec.Command(local, "members").CombinedOutput(); err != nil || !bytes.Contains(out, []byte("Vega")) {
		t.Fatalf("lost history: %v %s", err, out)
	}
	if runtime.GOOS != "windows" {
		target := filepath.Join(project, "child")
		if err := os.Mkdir(target, 0755); err != nil {
			t.Fatal(err)
		}
		link := filepath.Join(cwd, "link")
		if err := os.Symlink(target, link); err != nil {
			t.Fatal(err)
		}
		initProject("--root", link+"/..", "--json")
		if _, err := os.Stat(filepath.Join(cwd, "channel")); !os.IsNotExist(err) {
			t.Fatal("initialized a different project through symlink")
		}
	}
	if err := os.WriteFile(local, []byte("unrecognized"), 0755); err != nil {
		t.Fatal(err)
	}
	out, err := run("--json")
	var failure struct{ Error string }
	if err == nil || json.Unmarshal(out, &failure) != nil || !strings.Contains(strings.ToLower(failure.Error), "mismatch") {
		t.Fatalf("expected mismatch: %v %s", err, out)
	}
	if data, err := os.ReadFile(local); err != nil || string(data) != "unrecognized" {
		t.Fatal("replaced existing file")
	}
}
