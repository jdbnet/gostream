package auth

import (
	"testing"
	"time"

	"github.com/pquerna/otp/totp"
)

func TestAccountsSessionsAndTwoFactor(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	u, err := store.CreateFirst("Admin", "A@Example.com", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateFirst("Two", "b@example.com", "correct horse battery"); err != ErrSetupDone {
		t.Fatalf("second setup: %v", err)
	}
	if _, err := store.Create("Short", "c@example.com", "short"); err == nil {
		t.Fatal("short password accepted")
	}
	if _, err := store.Authenticate("a@example.com", "wrong password!"); err != ErrBadLogin {
		t.Fatalf("wrong password: %v", err)
	}
	if _, err := store.Authenticate("a@example.com", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	token, _ := store.NewSession(u.ID, false)
	other, _ := store.NewSession(u.ID, false)
	if _, err := store.Session(token); err != nil {
		t.Fatal(err)
	}
	if err := store.SetPassword(u.ID, "a different password", token); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Session(other); err == nil {
		t.Fatal("other session survived a password change")
	}
	if err := store.Delete(u.ID); err != ErrLastUser {
		t.Fatalf("delete last: %v", err)
	}

	secret, _, err := store.BeginTOTP(u)
	if err != nil {
		t.Fatal(err)
	}
	code, _ := totp.GenerateCode(secret, time.Now())
	backups, err := store.ConfirmTOTP(u.ID, code)
	if err != nil {
		t.Fatal(err)
	}
	pending, _ := store.NewSession(u.ID, true)
	if _, err := store.Session(pending); err == nil {
		t.Fatal("a pending session must not sign anyone in")
	}
	full, err := store.VerifySecondFactor(pending, backups[0])
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Session(full); err != nil {
		t.Fatal(err)
	}
	pending, _ = store.NewSession(u.ID, true)
	if _, err := store.VerifySecondFactor(pending, backups[0]); err != ErrBadCode {
		t.Fatalf("backup code reused: %v", err)
	}
}
