// Package skill installs the native program and its matching instructions.
package skill

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// Install copies the complete skill. Refuse to replace local edits.
func Install(target string, resources fs.FS, executable string) error {
	var dirs []string
	switch target {
	case "codex":
		dirs = []string{".agents"}
	case "claude", "gemini":
		dirs = []string{"." + target}
	case "all":
		dirs = []string{".agents", ".claude", ".gemini"}
	default:
		return fmt.Errorf("unknown skill target %q", target)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(home)
	if err != nil {
		return err
	}
	defer root.Close()
	var errs []error
	for _, dir := range dirs {
		if err := Copy(root, filepath.Join(dir, "skills", "ekko"), resources, executable); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func Copy(root *os.Root, dir string, resources fs.FS, executable string) error {
	const prefix = "skills/ekko/"
	program, launcher := "scripts/ekko", "scripts/ekko-init"
	if runtime.GOOS == "windows" {
		program += ".exe"
		launcher += ".cmd"
	}
	files := []string{"LICENSE", prefix + "agents/openai.yaml", prefix + "references/setup.md", prefix + "references/messages.md", prefix + launcher, program, prefix + "SKILL.md"}
	if runtime.GOOS == "windows" {
		files = append([]string{prefix + "scripts/ekko-init.ps1"}, files...)
	}
	// Install the discovery entry last so incomplete installations stay hidden.
	for _, file := range files {
		var data []byte
		var err error
		mode := fs.FileMode(0644)
		if file == program {
			data, err = os.ReadFile(executable)
		} else {
			data, err = fs.ReadFile(resources, file)
		}
		if err != nil {
			return err
		}
		if file == program || file == prefix+launcher {
			mode = 0755
		}
		path := filepath.Join(dir, filepath.FromSlash(strings.TrimPrefix(file, prefix)))
		if err := put(root, path, data, mode); err != nil {
			return err
		}
	}
	return nil
}

func put(root *os.Root, path string, data []byte, mode fs.FileMode) error {
	if err := root.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	if info, err := root.Lstat(path); err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("refusing to replace non-regular file %s", path)
		}
		current, err := root.ReadFile(path)
		if err != nil {
			return err
		}
		if !bytes.Equal(current, data) {
			return fmt.Errorf("%s already exists with different contents", path)
		}
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	file, err := root.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(data)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return errors.Join(err, root.Remove(path))
	}
	return nil
}
