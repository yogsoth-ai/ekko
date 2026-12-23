package chat

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// A page is one part of a fixed view. Only a complete view carries a receipt.
type Page struct {
	Messages []Message `json:"messages"`
	Snapshot int64     `json:"snapshot"`
	Next     string    `json:"next,omitempty"`
	Receipt  string    `json:"receipt,omitempty"`
}

type Message struct {
	ID      int64  `json:"id"`
	Offset  int64  `json:"offset"`
	Time    string `json:"time"`
	Name    string `json:"name"`
	Body    string `json:"body"`
	Section string `json:"section"`
	Part    int    `json:"part"`
	More    bool   `json:"more"`
}

const (
	windowSize = 32
	pageBytes  = 8192
	pageItems  = 24
)

type view struct {
	owner, nonce string
	seen, high   int64
}

// Cursors carry no message content. Signing with the per-sync nonce prevents
// editing a cursor to skip the mention pass or jump straight to a receipt.
type cursor struct {
	Stage             string
	First, Last, Skip int64
	Part              int
}

func (v view) sign(value string) string {
	mac := hmac.New(sha256.New, []byte(v.nonce))
	mac.Write([]byte(value))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (v view) receipt() string { return v.sign("complete") }

func (v view) encode(c cursor) string {
	b, _ := json.Marshal(c)
	raw := base64.RawURLEncoding.EncodeToString(b)
	return raw + "." + v.sign(raw)
}

var errSession = errors.New("unknown or inactive session")
var errReceipt = errors.New("finish the current sync and use its final receipt")

func (v view) decode(token string) (cursor, error) {
	var c cursor
	raw, tag, ok := strings.Cut(token, ".")
	if ok && len(raw) < 512 && hmac.Equal([]byte(tag), []byte(v.sign(raw))) {
		if b, err := base64.RawURLEncoding.DecodeString(raw); err == nil && json.Unmarshal(b, &c) == nil {
			return c, nil
		}
	}
	return c, errors.New("invalid or expired continuation")
}

type queryer interface {
	QueryRow(string, ...any) *sql.Row
}

func current(q queryer, session string) (view, error) {
	v := view{owner: sessionID(session)}
	err := q.QueryRow("SELECT batch,seen,snapshot FROM agents WHERE id=? AND active=1", v.owner).Scan(&v.nonce, &v.seen, &v.high)
	if errors.Is(err, sql.ErrNoRows) {
		return v, errSession
	}
	if err == nil && v.nonce == "" {
		return v, errReceipt
	}
	return v, err
}

func authorized(q queryer, session, receipt string) (view, error) {
	v, err := current(q, session)
	if err == nil && !hmac.Equal([]byte(v.receipt()), []byte(receipt)) {
		err = errReceipt
	}
	return v, err
}

// Sync rotates the nonce but leaves the confirmed high-water mark unchanged.
// The UPDATE snapshots the log in one statement. No write lock spans output.
func Sync(db *sql.DB, session string) (Page, error) {
	nonce, err := randomToken()
	if err != nil {
		return Page{}, err
	}
	v := view{owner: sessionID(session), nonce: nonce}
	err = db.QueryRow(`UPDATE agents SET batch=?,snapshot=(SELECT coalesce(max(id),0) FROM messages)
 WHERE id=? AND active=1 RETURNING seen,snapshot`, nonce, v.owner).Scan(&v.seen, &v.high)
	if errors.Is(err, sql.ErrNoRows) {
		return Page{}, errSession
	}
	if err != nil {
		return Page{}, err
	}
	return v.page(db, cursor{Stage: "mentions", First: v.seen + 1, Last: v.high, Part: 1})
}

func Next(db *sql.DB, session, continuation string) (Page, error) {
	v, err := current(db, session)
	if err != nil {
		return Page{}, err
	}
	c, err := v.decode(continuation)
	if err != nil {
		return Page{}, err
	}
	return v.page(db, c)
}

// Read uses offsets in the same view even if other agents have since posted.
func Read(db *sql.DB, session, receipt string, start, end int64) (Page, error) {
	if start < 0 || end < start {
		return Page{}, errors.New("expected 0 <= start <= end")
	}
	v, err := authorized(db, session, receipt)
	if err != nil {
		return Page{}, err
	}
	return v.page(db, cursor{Stage: "history", First: max(1, v.high-end), Last: v.high - start, Part: 1})
}

func (v view) page(db *sql.DB, c cursor) (Page, error) {
	p := Page{Messages: []Message{}, Snapshot: v.high}
	budget := pageBytes
	for {
		if c.First > c.Last {
			if c.Stage == "mentions" {
				c = cursor{Stage: "window", First: max(1, v.high-windowSize+1), Last: v.high, Part: 1}
				continue
			}
			p.Receipt = v.receipt()
			return p, nil
		}
		if budget < utf8.UTFMax || len(p.Messages) >= pageItems {
			p.Next = v.encode(c)
			return p, nil
		}
		m, err := v.fetch(db, c, budget)
		if errors.Is(err, sql.ErrNoRows) {
			c.First = c.Last + 1
			continue
		}
		if err != nil {
			return Page{}, err
		}
		p.Messages = append(p.Messages, m)
		budget -= len(m.Body)
		if m.More {
			c.First = m.ID
			c.Skip += int64(len(m.Body))
			c.Part++
			p.Next = v.encode(c)
			return p, nil
		}
		c.First = m.ID + 1
		c.Skip = 0
		c.Part = 1
	}
}

// Slice by byte in SQLite so a very long message never needs to be loaded
// whole by the reader. One extra byte distinguishes an exact fit from a split.
func (v view) fetch(db *sql.DB, c cursor, budget int) (Message, error) {
	const columns = `SELECT m.id,m.stamp,a.name,substr(CAST(m.body AS BLOB),?,?) `
	query := columns + `FROM messages m JOIN agents a ON a.id=m.author
 WHERE m.id BETWEEN ? AND ? ORDER BY m.id LIMIT 1`
	args := []any{c.Skip + 1, budget + 1}
	if c.Stage == "mentions" {
		query = columns + `FROM mentions x JOIN messages m ON m.id=x.msg JOIN agents a ON a.id=m.author
  WHERE x.target=? AND x.msg BETWEEN ? AND ? ORDER BY x.msg LIMIT 1`
		args = append(args, v.owner)
	}
	m := Message{Section: c.Stage, Part: c.Part}
	var b []byte
	if err := db.QueryRow(query, append(args, c.First, c.Last)...).Scan(&m.ID, &m.Time, &m.Name, &b); err != nil {
		return m, err
	}
	m.Offset = v.high - m.ID
	if len(b) > budget {
		cut := budget
		for cut > 0 && !utf8.RuneStart(b[cut]) {
			cut--
		}
		if cut == 0 {
			return m, fmt.Errorf("invalid UTF-8 in message %d", m.ID)
		}
		b = b[:cut]
		m.More = true
	}
	m.Body = string(b)
	return m, nil
}

func Ack(db *sql.DB, session, receipt string) error {
	v, err := authorized(db, session, receipt)
	if err != nil {
		return err
	}
	result, err := db.Exec("UPDATE agents SET seen=snapshot,batch='' WHERE id=? AND active=1 AND batch=?", v.owner, v.nonce)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return errReceipt
	}
	return err
}
