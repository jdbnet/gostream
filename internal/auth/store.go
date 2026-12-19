// Package auth keeps accounts and sign-in sessions in their own database next to the config file,
// so a broken station database never locks anyone out of Settings.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jmoiron/sqlx"
	"github.com/pquerna/otp/totp"
	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

const (
	SessionTTL  = 30 * 24 * time.Hour
	pendingTTL  = 5 * time.Minute
	MinPassword = 10
)

var (
	ErrBadLogin   = errors.New("invalid email or password")
	ErrBadCode    = errors.New("invalid verification code")
	ErrNoUser     = errors.New("account not found")
	ErrEmailTaken = errors.New("that email already has an account")
	ErrLastUser   = errors.New("the last account cannot be deleted")
	ErrSetupDone  = errors.New("setup has already been completed")
)

type User struct {
	ID          int64     `db:"id" json:"id"`
	Name        string    `db:"name" json:"name"`
	Email       string    `db:"email" json:"email"`
	Password    string    `db:"password" json:"-"`
	TOTPSecret  string    `db:"totp_secret" json:"-"`
	TOTPPending string    `db:"totp_pending" json:"-"`
	BackupCodes string    `db:"backup_codes" json:"-"`
	CreatedAt   time.Time `db:"created_at" json:"created_at"`
	TwoFactor   bool      `db:"-" json:"two_factor"`
}

type Store struct{ db *sqlx.DB }

func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "auth.db")
	db, err := sqlx.Connect("sqlite", "file:"+path+"?_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)&_pragma=cache_size(-256)&_pragma=mmap_size(0)&_pragma=temp_store(FILE)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			email TEXT NOT NULL UNIQUE,
			password TEXT NOT NULL,
			totp_secret TEXT NOT NULL DEFAULT '',
			totp_pending TEXT NOT NULL DEFAULT '',
			backup_codes TEXT NOT NULL DEFAULT '',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS sessions (
			token TEXT PRIMARY KEY,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			pending INTEGER NOT NULL DEFAULT 0,
			attempts INTEGER NOT NULL DEFAULT 0,
			expires_at INTEGER NOT NULL
		);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	_ = os.Chmod(path, 0o600)
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func randomToken() string {
	b := make([]byte, 32)
	rand.Read(b) // never fails
	return base64.RawURLEncoding.EncodeToString(b)
}

func digest(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func normaliseEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func hashPassword(password string) (string, error) {
	if len(password) < MinPassword {
		return "", fmt.Errorf("password must be at least %d characters", MinPassword)
	}
	if len(password) > 72 {
		return "", errors.New("password must be 72 characters or fewer")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	return string(hash), err
}

func (s *Store) Count() (int, error) {
	var n int
	err := s.db.Get(&n, `SELECT COUNT(*) FROM users`)
	return n, err
}

func validate(name, email string) (string, string, error) {
	name, email = strings.TrimSpace(name), normaliseEmail(email)
	if name == "" {
		return "", "", errors.New("name is required")
	}
	if at := strings.Index(email, "@"); at < 1 || at == len(email)-1 {
		return "", "", errors.New("enter a valid email address")
	}
	return name, email, nil
}

func (s *Store) insert(query, name, email, password string) (*User, error) {
	name, email, err := validate(name, email)
	if err != nil {
		return nil, err
	}
	hash, err := hashPassword(password)
	if err != nil {
		return nil, err
	}
	res, err := s.db.Exec(query, name, email, hash)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return nil, ErrEmailTaken
		}
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrSetupDone
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return s.User(id)
}

// CreateFirst makes the first account and fails once any account exists.
func (s *Store) CreateFirst(name, email, password string) (*User, error) {
	return s.insert(`INSERT INTO users (name, email, password) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)`, name, email, password)
}

func (s *Store) Create(name, email, password string) (*User, error) {
	return s.insert(`INSERT INTO users (name, email, password) VALUES (?, ?, ?)`, name, email, password)
}

func (s *Store) one(query string, arg any) (*User, error) {
	var u User
	err := s.db.Get(&u, query, arg)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNoUser
	}
	if err != nil {
		return nil, err
	}
	u.TwoFactor = u.TOTPSecret != ""
	return &u, nil
}

func (s *Store) User(id int64) (*User, error) { return s.one(`SELECT * FROM users WHERE id = ?`, id) }

func (s *Store) ByEmail(email string) (*User, error) {
	return s.one(`SELECT * FROM users WHERE email = ?`, normaliseEmail(email))
}

func (s *Store) Users() ([]User, error) {
	users := []User{}
	if err := s.db.Select(&users, `SELECT * FROM users ORDER BY name`); err != nil {
		return nil, err
	}
	for i := range users {
		users[i].TwoFactor = users[i].TOTPSecret != ""
	}
	return users, nil
}

func (s *Store) Delete(id int64) error {
	res, err := s.db.Exec(`DELETE FROM users WHERE id = ? AND (SELECT COUNT(*) FROM users) > 1`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrLastUser
	}
	return nil
}

// dummy keeps a failed lookup as slow as a wrong password.
var dummy, _ = bcrypt.GenerateFromPassword([]byte("not-a-real-password"), bcrypt.DefaultCost)

func (s *Store) Authenticate(email, password string) (*User, error) {
	u, err := s.ByEmail(email)
	if err != nil {
		bcrypt.CompareHashAndPassword(dummy, []byte(password))
		return nil, ErrBadLogin
	}
	if bcrypt.CompareHashAndPassword([]byte(u.Password), []byte(password)) != nil {
		return nil, ErrBadLogin
	}
	return u, nil
}

// SetPassword changes a password and signs the user out everywhere except keepToken.
func (s *Store) SetPassword(id int64, password, keepToken string) error {
	hash, err := hashPassword(password)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE users SET password = ? WHERE id = ?`, hash, id); err != nil {
		return err
	}
	_, err = s.db.Exec(`DELETE FROM sessions WHERE user_id = ? AND token <> ?`, id, digest(keepToken))
	return err
}

// --- Sessions ----------------------------------------------------------------

// NewSession returns the cookie token. A pending session only lets the holder finish two-factor sign-in.
func (s *Store) NewSession(userID int64, pending bool) (string, error) {
	ttl := SessionTTL
	if pending {
		ttl = pendingTTL
	}
	token := randomToken()
	now := time.Now()
	_, _ = s.db.Exec(`DELETE FROM sessions WHERE expires_at < ?`, now.Unix())
	_, err := s.db.Exec(`INSERT INTO sessions (token, user_id, pending, expires_at) VALUES (?, ?, ?, ?)`, digest(token), userID, pending, now.Add(ttl).Unix())
	return token, err
}

func (s *Store) session(token string, pending bool) (*User, error) {
	if token == "" {
		return nil, ErrNoUser
	}
	var id int64
	err := s.db.Get(&id, `SELECT user_id FROM sessions WHERE token = ? AND pending = ? AND expires_at >= ?`, digest(token), pending, time.Now().Unix())
	if err != nil {
		return nil, ErrNoUser
	}
	return s.User(id)
}

// Session returns the signed-in user for a cookie token.
func (s *Store) Session(token string) (*User, error) { return s.session(token, false) }

func (s *Store) EndSession(token string) {
	_, _ = s.db.Exec(`DELETE FROM sessions WHERE token = ?`, digest(token))
}

// --- Two-factor --------------------------------------------------------------

// VerifySecondFactor checks a TOTP or backup code for a pending session and swaps it for a full one.
func (s *Store) VerifySecondFactor(pendingToken, code string) (string, error) {
	u, err := s.session(pendingToken, true)
	if err != nil {
		return "", errors.New("sign in again")
	}
	var attempts int
	_ = s.db.Get(&attempts, `UPDATE sessions SET attempts = attempts + 1 WHERE token = ? RETURNING attempts`, digest(pendingToken))
	if attempts > 5 {
		s.EndSession(pendingToken)
		return "", errors.New("too many attempts, sign in again")
	}
	code = strings.TrimSpace(code)
	if !totp.Validate(code, u.TOTPSecret) && !s.useBackupCode(u, code) {
		return "", ErrBadCode
	}
	s.EndSession(pendingToken)
	return s.NewSession(u.ID, false)
}

func (s *Store) useBackupCode(u *User, code string) bool {
	var hashes []string
	if json.Unmarshal([]byte(u.BackupCodes), &hashes) != nil {
		return false
	}
	want := digest(strings.ToUpper(code))
	for i, h := range hashes {
		if h == want {
			rest, _ := json.Marshal(append(hashes[:i], hashes[i+1:]...))
			_, err := s.db.Exec(`UPDATE users SET backup_codes = ? WHERE id = ?`, string(rest), u.ID)
			return err == nil
		}
	}
	return false
}

// BeginTOTP makes a secret that takes effect once a code from it is confirmed.
func (s *Store) BeginTOTP(u *User) (secret string, key string, err error) {
	k, err := totp.Generate(totp.GenerateOpts{Issuer: "GoStream", AccountName: u.Email})
	if err != nil {
		return "", "", err
	}
	_, err = s.db.Exec(`UPDATE users SET totp_pending = ? WHERE id = ?`, k.Secret(), u.ID)
	return k.Secret(), k.URL(), err
}

func (s *Store) ConfirmTOTP(userID int64, code string) ([]string, error) {
	u, err := s.User(userID)
	if err != nil {
		return nil, err
	}
	if u.TOTPPending == "" || !totp.Validate(strings.TrimSpace(code), u.TOTPPending) {
		return nil, ErrBadCode
	}
	codes, hashes := make([]string, 10), make([]string, 10)
	for i := range codes {
		codes[i] = strings.ToUpper(randomToken()[:10])
		hashes[i] = digest(codes[i])
	}
	encoded, _ := json.Marshal(hashes)
	_, err = s.db.Exec(`UPDATE users SET totp_secret = totp_pending, totp_pending = '', backup_codes = ? WHERE id = ?`, string(encoded), userID)
	return codes, err
}

func (s *Store) DisableTOTP(userID int64) error {
	_, err := s.db.Exec(`UPDATE users SET totp_secret = '', totp_pending = '', backup_codes = '' WHERE id = ?`, userID)
	return err
}

// Reset gives an account a new random password, turns off two-factor and ends its sessions.
func (s *Store) Reset(email string) (string, error) {
	u, err := s.ByEmail(email)
	if err != nil {
		return "", err
	}
	password := randomToken()[:20]
	if err := s.SetPassword(u.ID, password, ""); err != nil {
		return "", err
	}
	return password, s.DisableTOTP(u.ID)
}
