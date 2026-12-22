package chat

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"
)

const (
	applicationID = 0x454b4b4f // EKKO
	schemaVersion = 1
)

const schema = `
CREATE TABLE agents (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	active INTEGER NOT NULL DEFAULT 1,
	seen INTEGER NOT NULL DEFAULT 0,
	batch TEXT NOT NULL DEFAULT '',
	snapshot INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX active_agent_names ON agents(name) WHERE active = 1;

CREATE TABLE messages (
	id INTEGER PRIMARY KEY,
	author TEXT NOT NULL REFERENCES agents(id),
	stamp TEXT NOT NULL,
	body TEXT NOT NULL,
	receipt TEXT NOT NULL UNIQUE,
	digest TEXT NOT NULL
);

CREATE TABLE mentions (
	target TEXT REFERENCES agents(id),
	msg INTEGER REFERENCES messages(id),
	PRIMARY KEY(target, msg)
);
`

// Open opens the project's channel. With an empty root, initialization uses
// the current directory and normal opens search it and its ancestors.
func Open(root string, init bool) (*sql.DB, error) {
	path, err := databasePath(root, init)
	if err != nil {
		return nil, err
	}
	var created bool
	if init {
		created, err = createDatabaseFile(path)
		if err != nil {
			return nil, err
		}
	}

	db, err := sql.Open("sqlite", databaseDSN(path))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := prepareDatabase(db, created); err != nil {
		db.Close()
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	if init {
		if err := ignoreDatabase(filepath.Dir(path)); err != nil {
			db.Close()
			return nil, err
		}
	}
	return db, nil
}

func databasePath(root string, init bool) (string, error) {
	dir, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	for {
		path := filepath.Join(dir, "channel", "ekko.db")
		if init {
			return path, nil
		}
		_, err := os.Stat(path)
		if err == nil {
			return path, nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(dir)
		if root != "" || parent == dir {
			return "", fmt.Errorf("no Ekko channel found, run ekko init: %w", os.ErrNotExist)
		}
		dir = parent
	}
}

// Only a file we created exclusively may receive a new schema.
func createDatabaseFile(path string) (bool, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return false, err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if errors.Is(err, os.ErrExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, f.Close()
}

func databaseDSN(path string) string {
	path = filepath.ToSlash(path)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path // Windows drive letters belong in the URI path.
	}
	params := url.Values{
		"mode":    {"rw"},
		"_txlock": {"immediate"},
		"_pragma": {"busy_timeout(5000)", "foreign_keys(ON)", "synchronous(FULL)"},
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: params.Encode()}
	return u.String()
}

func prepareDatabase(db *sql.DB, created bool) error {
	if created {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		header := fmt.Sprintf("PRAGMA application_id = %d; PRAGMA user_version = %d;", applicationID, schemaVersion)
		if _, err := tx.Exec(schema + header); err != nil {
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}

	// Changing journal mode persists in the file, so check ownership first.
	var id, version int
	if err := db.QueryRow("PRAGMA application_id").Scan(&id); err != nil {
		return err
	}
	if id != applicationID {
		return errors.New("not an Ekko database")
	}
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version != schemaVersion {
		return fmt.Errorf("unsupported Ekko schema version %d (expected %d)", version, schemaVersion)
	}

	var mode string
	if err := db.QueryRow("PRAGMA journal_mode = WAL").Scan(&mode); err != nil {
		return err
	}
	if mode != "wal" {
		return fmt.Errorf("could not enable WAL, journal mode is %s", mode)
	}
	return nil
}

func ignoreDatabase(dir string) error {
	path := filepath.Join(dir, ".gitignore")
	const rules = "/ekko.db\n/ekko.db-*\n"
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return os.WriteFile(path, []byte(rules), 0o600)
	}
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	existing := strings.ReplaceAll(string(data), "\r\n", "\n")
	if strings.Contains("\n"+existing, "\n"+rules) {
		return nil
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	if len(data) > 0 && data[len(data)-1] != '\n' {
		_, err = f.WriteString("\n")
	}
	if err == nil {
		_, err = f.WriteString(rules)
	}
	return errors.Join(err, f.Close())
}
