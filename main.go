package main

import (
	"embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/yogsoth-ai/ekko/internal/chat"
	"github.com/yogsoth-ai/ekko/internal/skill"
)

//go:embed skills/ekko/SKILL.md skills/ekko/agents skills/ekko/references skills/ekko/scripts/ekko-init skills/ekko/scripts/ekko-init.cmd skills/ekko/scripts/ekko-init.ps1 LICENSE
var resources embed.FS

func main() {
	os.Exit(run(os.Args[0], os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(argv0 string, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	var cmd command
	err := cmd.parse(argv0, args)
	out := output{w: stdout, asJSON: cmd.asJSON}
	if errors.Is(err, flag.ErrHelp) {
		if err := out.result(map[string]string{"help": helpText}, helpText); err != nil {
			fmt.Fprintln(stderr, "ekko:", err)
			return 1
		}
		return 0
	}
	if err != nil {
		out.report(stderr, err)
		return 2
	}
	if err := cmd.execute(stdin, &out); err != nil {
		out.report(stderr, err)
		return 1
	}
	return 0
}

func (cmd command) execute(stdin io.Reader, out *output) error {
	if cmd.verb == "install-skill" {
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		return out.ok("Installed skill for "+cmd.arg, skill.Install(cmd.arg, resources, exe))
	}

	db, err := chat.Open(cmd.root, cmd.verb == "init")
	if err != nil {
		return err
	}
	defer db.Close()

	switch cmd.verb {
	case "init":
		return out.ok("Initialized Ekko", nil)
	case "join":
		token, err := chat.Join(db, cmd.arg)
		if err != nil {
			return err
		}
		// Join has committed. The caller needs this token even if Sync fails.
		if err := out.joined(token); err != nil {
			return err
		}
		page, err := chat.Sync(db, token)
		if err != nil {
			return fmt.Errorf("joined, but initial sync failed: %w. Retry sync with this session", err)
		}
		return out.page(page, nil)
	case "sync":
		return out.page(chat.Sync(db, cmd.session))
	case "next":
		return out.page(chat.Next(db, cmd.session, cmd.arg))
	case "read":
		return out.page(chat.Read(db, cmd.session, cmd.arg, cmd.start, cmd.end))
	case "say":
		body, err := cmd.say.body(stdin)
		if err != nil {
			return err
		}
		id, err := chat.Say(db, cmd.session, cmd.arg, body, cmd.say.targets)
		if err != nil {
			return err
		}
		return out.result(map[string]int64{"id": id}, fmt.Sprintf("Sent message %d", id))
	case "ack":
		return out.ok("Acknowledged", chat.Ack(db, cmd.session, cmd.arg))
	case "members":
		return out.members(chat.Members(db))
	case "leave":
		return out.ok("Left Ekko", chat.Leave(db, cmd.session))
	default:
		return fmt.Errorf("unknown command %q", cmd.verb)
	}
}
