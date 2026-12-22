package chat

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Say consumes a complete view and appends one message atomically. A retry
// after a lost response gets the original ID, including after the next sync.
func Say(db *sql.DB, session, receipt, body string, targets []string) (int64, error) {
	if receipt == "" {
		return 0, errReceipt
	}
	if body == "" || !utf8.ValidString(body) {
		return 0, errors.New("expected a nonempty UTF-8 message")
	}
	owner := sessionID(session)
	h := sha256.New()
	json.NewEncoder(h).Encode(targets) // nil (automatic) and [] (literal) differ
	h.Write([]byte(body))
	digest := hex.EncodeToString(h.Sum(nil))

	tx, err := db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var id int64
	var previous string
	err = tx.QueryRow("SELECT id,digest FROM messages WHERE receipt=? AND author=?", receipt, owner).Scan(&id, &previous)
	if err == nil {
		if previous != digest {
			return 0, errors.New("receipt already used for a different message")
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	v, err := authorized(tx, session, receipt)
	if err != nil {
		return 0, err
	}
	if targets == nil {
		targets = detectMentions(body)
	}
	ids := make(map[string]bool)
	for _, name := range targets {
		var target string
		err = tx.QueryRow("SELECT id FROM agents WHERE name=? AND active=1", name).Scan(&target)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, fmt.Errorf("unknown recipient %q (see members or use --literal)", name)
		}
		if err != nil {
			return 0, err
		}
		ids[target] = true
	}
	result, err := tx.Exec("INSERT INTO messages(author,stamp,body,receipt,digest) VALUES (?,?,?,?,?)", owner, nowStamp(), body, receipt, digest)
	if err != nil {
		return 0, err
	}
	id, err = result.LastInsertId()
	if err != nil {
		return 0, err
	}
	for target := range ids {
		if _, err = tx.Exec("INSERT INTO mentions(target,msg) VALUES (?,?)", target, id); err != nil {
			return 0, err
		}
	}
	if _, err = tx.Exec("UPDATE agents SET seen=snapshot,batch='' WHERE id=? AND batch=?", owner, v.nonce); err != nil {
		return 0, err
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return id, nil
}

// Detect ordinary chat addresses, preserving the message itself byte for
// byte. --to is authoritative for arbitrary names or non-prose payloads.
func detectMentions(body string) []string {
	var targets []string
	var fence string
	for line := range strings.SplitSeq(body, "\n") {
		trimmed := strings.TrimSpace(line)
		if fence != "" {
			if strings.HasPrefix(trimmed, fence) {
				fence = ""
			}
			continue
		}
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			fence = trimmed[:3]
			continue
		}
		inline, boundary := false, true
		for pos, ch := range line {
			if ch == '`' {
				inline = !inline
			}
			if ch == '@' && boundary && !inline {
				word := line[pos+1:]
				if n := strings.IndexFunc(word, func(r rune) bool {
					return unicode.IsSpace(r) || strings.ContainsRune(",;:!?()[]{}<>，。；：！？（）【】、‘’“”\"'`", r)
				}); n >= 0 {
					word = word[:n]
				}
				if name := strings.TrimRight(word, "."); name != "" {
					targets = append(targets, name)
				}
			}
			boundary = unicode.IsSpace(ch) || strings.ContainsRune(",;:!?([{，。；：！？（【、", ch)
		}
	}
	return targets
}
