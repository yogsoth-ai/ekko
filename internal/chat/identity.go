package chat

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"time"
	"unicode"
	"unicode/utf8"
)

// Member identifies an active session without exposing its private token.
type Member struct {
	Name string `json:"name"`
	ID   string `json:"id"`
}

func randomToken() (string, error) {
	var buf [32]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf[:]), nil
}

func sessionID(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func nowStamp() string {
	return time.Now().Format("2006/01/02 15:04:05")
}

// Join creates a new session and returns its private token.
func Join(db *sql.DB, name string) (string, error) {
	if name == "" || !utf8.ValidString(name) {
		return "", errors.New("name must be a nonempty UTF-8 string")
	}
	for _, r := range name {
		if r == '@' || unicode.IsSpace(r) || unicode.IsControl(r) {
			return "", errors.New("name cannot contain @, whitespace or control characters")
		}
	}

	token, err := randomToken()
	if err != nil {
		return "", fmt.Errorf("generate session token: %w", err)
	}
	// Let the partial unique index arbitrate simultaneous joins.
	result, err := db.Exec(`
		INSERT INTO agents (id, name) VALUES (?, ?)
		ON CONFLICT(name) WHERE active = 1 DO NOTHING`, sessionID(token), name)
	if err != nil {
		return "", fmt.Errorf("join channel: %w", err)
	}
	n, err := result.RowsAffected()
	if err != nil {
		return "", err
	}
	if n == 0 {
		return "", fmt.Errorf("name %q is already in use", name)
	}
	return token, nil
}

// Leave releases the name and preserves the original author of each message.
func Leave(db *sql.DB, session string) error {
	result, err := db.Exec("UPDATE agents SET active = 0 WHERE id = ? AND active = 1", sessionID(session))
	if err != nil {
		return fmt.Errorf("leave channel: %w", err)
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return errors.New("invalid or inactive session")
	}
	return nil
}

// Members lists active sessions in case-sensitive name order.
func Members(db *sql.DB) ([]Member, error) {
	rows, err := db.Query("SELECT name, id FROM agents WHERE active = 1 ORDER BY name")
	if err != nil {
		return nil, fmt.Errorf("list members: %w", err)
	}
	defer rows.Close()

	members := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.Name, &m.ID); err != nil {
			return nil, err
		}
		members = append(members, m)
	}
	return members, rows.Err()
}
