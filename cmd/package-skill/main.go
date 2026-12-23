// Command package-skill turns the Go source and skill into one offline bundle.
// Run from the repository root. Optional arguments select GOOS and GOARCH.
package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func main() {
	if err := build(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func build(args []string) error {
	target, arch := runtime.GOOS, runtime.GOARCH
	if len(args) == 2 {
		target, arch = args[0], args[1]
	} else if len(args) != 0 {
		return errors.New("usage: go run ./cmd/package-skill [GOOS GOARCH]")
	}
	if (target != "windows" && target != "darwin" && target != "linux") || (arch != "amd64" && arch != "arm64") {
		return errors.New("choose windows, darwin or linux and amd64 or arm64")
	}
	name := "ekko-" + target + "-" + arch
	dir := filepath.Join("dist", name, "ekko")
	program, launcher := "ekko", "ekko-init"
	if target == "windows" {
		program += ".exe"
		launcher += ".cmd"
	}
	files := []string{"SKILL.md", "agents/openai.yaml", "references/setup.md", "references/messages.md", "scripts/" + launcher, "LICENSE"}
	if target == "windows" {
		files = append(files, "scripts/ekko-init.ps1")
	}
	for _, relative := range files {
		src := filepath.Join("skills", "ekko", relative)
		if relative == "LICENSE" {
			src = "LICENSE"
		}
		data, err := os.ReadFile(src)
		if err != nil {
			return err
		}
		dst := filepath.Join(dir, relative)
		if err = os.MkdirAll(filepath.Dir(dst), 0755); err != nil {
			return err
		}
		if err = os.WriteFile(dst, data, 0644); err != nil {
			return err
		}
		if relative == "scripts/"+launcher {
			if err = os.Chmod(dst, 0755); err != nil {
				return err
			}
		}
	}
	binary := "scripts/" + program
	cmd := exec.Command("go", "build", "-o", filepath.Join(dir, binary), "-ldflags=-s -w", ".")
	cmd.Env = append(os.Environ(), "GOOS="+target, "GOARCH="+arch, "CGO_ENABLED=0")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if err := cmd.Run(); err != nil {
		return err
	}
	archive := filepath.Join("dist", name+".zip")
	out, err := os.Create(archive)
	if err != nil {
		return err
	}
	zw := zip.NewWriter(out)
	for _, rel := range append(files, binary) {
		mode := os.FileMode(0644)
		if rel == binary || rel == "scripts/"+launcher {
			mode = 0755
		}
		header := &zip.FileHeader{Name: "ekko/" + rel, Method: zip.Deflate}
		header.SetMode(mode)
		entry, e := zw.CreateHeader(header)
		if e != nil {
			err = e
			break
		}
		source, e := os.Open(filepath.Join(dir, rel))
		if e != nil {
			err = e
			break
		}
		_, e = io.Copy(entry, source)
		if e = errors.Join(e, source.Close()); e != nil {
			err = e
			break
		}
	}
	if err = errors.Join(err, zw.Close(), out.Close()); err != nil {
		return err
	}
	fmt.Println(archive)
	return nil
}
