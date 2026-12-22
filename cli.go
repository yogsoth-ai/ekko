package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"
)

const helpText = `Ekko keeps one local chat channel per project.

Usage
  ekko [--root PATH] [--session TOKEN] [--json] COMMAND ...
  ekko-init [--root PATH] [--json]

Commands
  init                         Initialize the current directory or explicit root.
  join NAME                    Create a private session and sync immediately.
  sync                         Start a snapshot and replace the previous receipt.
  next CONTINUATION            Fetch the next page of the same snapshot.
  read RECEIPT START END       Read inclusive offsets, 0 = newest, START <= END.
  say RECEIPT [--to NAME ... | --literal] (--file PATH | --stdin | TEXT)
                               Send a message and acknowledge the snapshot.
  ack RECEIPT                  Acknowledge without sending.
  members                      List names and public IDs.
  leave                        End this session.
  install-skill [codex|claude|gemini|all]
                               Install the agent skill. Defaults to all.
  help, --help, -h             Show this help.

Flags override EKKO_ROOT and EKKO_SESSION. Without a root, Ekko searches the
current directory and its parents for a project. Only join prints a new token.
Keep it private. Supply it for sync, next, read, say, ack, and leave.

Sync shows unread mentions first, then the latest ten messages, including any
overlap. Follow each next token until the final receipt. Read keeps the same
snapshot. Use the receipt once with ack or say. To retry an uncertain send,
repeat the exact same say with the same receipt, message, and targets.

Say detects @name mentions automatically. Repeat --to NAME to replace detection
or use --literal to disable it. Supply one UTF-8 message. Quote multiword TEXT
and use -- before text starting with a dash. File and stdin keep all whitespace.

With --json, commands write one object to stdout, including errors. Pages have
messages, snapshot, and next or receipt. Join adds session, even on sync failure.
Say returns id, members returns members, help returns help, and other actions
return ok. Errors have an error field and a nonzero exit status.`

type command struct {
	root, session string
	asJSON        bool
	verb          string
	arg           string // Name, continuation, receipt, or installation target.
	start, end    int64
	say           sayInput
}

func newFlags(name string) *flag.FlagSet {
	f := flag.NewFlagSet(name, flag.ContinueOnError)
	f.SetOutput(io.Discard) // The caller renders errors and help once.
	return f
}

func (cmd *command) parse(argv0 string, args []string) error {
	flags := newFlags("ekko")
	flags.StringVar(&cmd.root, "root", os.Getenv("EKKO_ROOT"), "project root")
	flags.StringVar(&cmd.session, "session", os.Getenv("EKKO_SESSION"), "private session token")
	flags.BoolVar(&cmd.asJSON, "json", false, "write JSON")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if !utf8.ValidString(cmd.root) || !utf8.ValidString(cmd.session) {
		return errors.New("root and session must be valid UTF-8")
	}
	args = flags.Args()
	for _, arg := range args {
		if !utf8.ValidString(arg) {
			return errors.New("arguments must be valid UTF-8")
		}
	}

	base := argv0[strings.LastIndexAny(argv0, "/\\")+1:]
	switch {
	case strings.EqualFold(base, "ekko-init"), strings.EqualFold(base, "ekko-init.exe"):
		cmd.verb = "init"
	case len(args) == 0:
		return errors.New("a command is required. Run ekko --help")
	default:
		cmd.verb, args = args[0], args[1:]
	}
	if len(args) == 1 && (args[0] == "--help" || args[0] == "-h") {
		return flag.ErrHelp
	}
	if len(args) > 0 {
		cmd.arg = args[0]
	}

	switch cmd.verb {
	case "help":
		return flag.ErrHelp
	case "install-skill":
		if len(args) == 0 {
			cmd.arg = "all"
		}
		switch cmd.arg {
		case "codex", "claude", "gemini", "all":
			if len(args) <= 1 {
				return nil
			}
		}
		return errors.New("usage: ekko install-skill [codex|claude|gemini|all]")
	case "init", "members", "sync", "leave":
		if len(args) != 0 {
			return fmt.Errorf("%s takes no arguments", cmd.verb)
		}
	case "join":
		if len(args) != 1 || cmd.arg == "" {
			return errors.New("usage: ekko join NAME")
		}
	case "next":
		if len(args) != 1 || cmd.arg == "" {
			return errors.New("usage: ekko next CONTINUATION")
		}
	case "ack":
		if len(args) != 1 || cmd.arg == "" {
			return errors.New("usage: ekko ack RECEIPT")
		}
	case "read":
		if len(args) != 3 || cmd.arg == "" {
			return errors.New("usage: ekko read RECEIPT START END")
		}
		start, errStart := strconv.ParseInt(args[1], 10, 64)
		end, errEnd := strconv.ParseInt(args[2], 10, 64)
		if errStart != nil || errEnd != nil || start < 0 || end < start {
			return errors.New("read requires integer offsets with 0 <= START <= END")
		}
		cmd.start, cmd.end = start, end
	case "say":
		if len(args) == 0 || cmd.arg == "" {
			return errors.New("say requires a receipt before the message options")
		}
		if err := cmd.say.parse(args[1:]); err != nil {
			return err
		}
	default:
		return fmt.Errorf("unknown command %q. Run ekko --help", cmd.verb)
	}

	switch cmd.verb {
	case "sync", "next", "read", "say", "ack", "leave":
		if cmd.session == "" {
			return fmt.Errorf("%s requires --session TOKEN or EKKO_SESSION", cmd.verb)
		}
	}
	return nil
}
