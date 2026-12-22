// Package skill installs Ekko's embedded instructions for local agents.
package skill

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

//go:embed SKILL.md
var instructions []byte

// Install installs the skill for the current user. An empty target selects Codex.
func Install(target string) error {
	var dirs []string
	switch target {
	case "", "codex":
		dirs = []string{".agents"}
	case "claude", "gemini":
		dirs = []string{"." + target}
	case "all":
		dirs = []string{".agents", ".claude", ".gemini"}
	default:
		return fmt.Errorf("unknown skill target %q (expected codex, claude, gemini, or all)", target)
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
		if err := installIn(root, filepath.Join(dir, "skills", "ekko")); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func installIn(root *os.Root, dir string) error {
	if err := root.MkdirAll(dir, 0o755); err != nil {
		return err
	}

	path := filepath.Join(dir, "SKILL.md")
	if info, err := root.Lstat(path); err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("refusing to replace non-regular file %s", path)
		}
		current, err := root.ReadFile(path)
		if err != nil {
			return err
		}
		if !bytes.Equal(current, instructions) {
			return fmt.Errorf("%s already exists with different contents", path)
		}
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	// Another installer may have created the file since Lstat.
	file, err := root.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, writeErr := file.Write(instructions)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		return errors.Join(err, root.Remove(path))
	}
	return nil
}
