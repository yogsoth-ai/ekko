package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"unicode/utf8"
)

type sayInput struct {
	text    string
	file    string
	stdin   bool
	targets []string // nil enables automatic matching, empty disables it.
}

func (s *sayInput) parse(args []string) error {
	flags := newFlags("say")
	literal := flags.Bool("literal", false, "disable mention detection")
	flags.BoolVar(&s.stdin, "stdin", false, "read the message from stdin")
	flags.Func("file", "read the message from a file", func(path string) error {
		if path == "" || s.file != "" {
			return errors.New("provide one nonempty path")
		}
		s.file = path
		return nil
	})
	flags.Func("to", "mention a member by name", func(name string) error {
		if name == "" {
			return errors.New("a name is required")
		}
		s.targets = append(s.targets, name)
		return nil
	})
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *literal {
		if len(s.targets) != 0 {
			return errors.New("say accepts either --literal or --to")
		}
		s.targets = []string{}
	}

	sources := flags.NArg()
	if s.stdin {
		sources++
	}
	if s.file != "" {
		sources++
	}
	if sources != 1 {
		return errors.New("say requires exactly one of --file PATH, --stdin, or a single TEXT argument")
	}
	s.text = flags.Arg(0)
	return nil
}

func (s sayInput) body(stdin io.Reader) (string, error) {
	var data []byte
	var err error
	switch {
	case s.stdin:
		data, err = io.ReadAll(stdin)
	case s.file != "":
		data, err = os.ReadFile(s.file)
	default:
		return s.text, nil // Command-line arguments were checked during parsing.
	}
	if err != nil {
		return "", fmt.Errorf("read message: %w", err)
	}
	if !utf8.Valid(data) {
		return "", errors.New("message must be valid UTF-8")
	}
	return string(data), nil
}
