package api

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"

	"gostream/internal/auth"
)

const (
	sessionCookie = "gostream_session"
	pendingCookie = "gostream_pending"
	ssoCookie     = "gostream_sso"
)

// limiter counts attempts per key in a sliding window.
type limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func (l *limiter) allow(key string, max int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.hits == nil || len(l.hits) > 10000 {
		l.hits = map[string][]time.Time{}
	}
	recent := l.hits[key][:0]
	for _, at := range l.hits[key] {
		if now.Sub(at) < window {
			recent = append(recent, at)
		}
	}
	if len(recent) >= max {
		l.hits[key] = recent
		return false
	}
	l.hits[key] = append(recent, now)
	return true
}

func secure(c *gin.Context) bool {
	return c.Request.TLS != nil || c.GetHeader("X-Forwarded-Proto") == "https"
}

func setCookie(c *gin.Context, name, value string, ttl time.Duration) {
	age := int(ttl.Seconds())
	if value == "" {
		age = -1
	}
	http.SetCookie(c.Writer, &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: age,
		HttpOnly: true, Secure: secure(c), SameSite: http.SameSiteLaxMode,
	})
}

func cookie(c *gin.Context, name string) string {
	value, _ := c.Cookie(name)
	return value
}

func (s *Server) currentUser(c *gin.Context) *auth.User {
	u, err := s.auth.Session(cookie(c, sessionCookie))
	if err != nil {
		return nil
	}
	return u
}

func (s *Server) requireUser(c *gin.Context) {
	u := s.currentUser(c)
	if u == nil {
		c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "sign in required"})
		return
	}
	c.Set("user", u)
	c.Next()
}

func user(c *gin.Context) *auth.User { return c.MustGet("user").(*auth.User) }

func fail(c *gin.Context, err error) {
	status := http.StatusBadRequest
	switch {
	case errors.Is(err, auth.ErrBadLogin), errors.Is(err, auth.ErrBadCode):
		status = http.StatusUnauthorized
	case errors.Is(err, auth.ErrNoUser):
		status = http.StatusNotFound
	case errors.Is(err, auth.ErrEmailTaken), errors.Is(err, auth.ErrSetupDone):
		status = http.StatusConflict
	}
	c.JSON(status, gin.H{"error": err.Error()})
}

func (s *Server) signIn(c *gin.Context, userID int64) bool {
	token, err := s.auth.NewSession(userID, false)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return false
	}
	setCookie(c, sessionCookie, token, auth.SessionTTL)
	return true
}

func (s *Server) ssoEnabled() bool {
	sso := s.config().SSO
	return sso.Enabled && sso.Issuer != "" && sso.ClientID != ""
}

func (s *Server) handleMe(c *gin.Context) {
	count, err := s.auth.Count()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	u := s.currentUser(c)
	c.JSON(http.StatusOK, gin.H{
		"logged_in":      u != nil,
		"setup_required": count == 0,
		"sso_enabled":    s.ssoEnabled(),
		"user":           u,
		"station_name":   s.config().Public.StationName,
	})
}

type credentials struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (s *Server) handleSetup(c *gin.Context) {
	var req credentials
	if err := c.BindJSON(&req); err != nil {
		return
	}
	u, err := s.auth.CreateFirst(req.Name, req.Email, req.Password)
	if err != nil {
		fail(c, err)
		return
	}
	if s.signIn(c, u.ID) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

func (s *Server) handleLogin(c *gin.Context) {
	var req credentials
	if err := c.BindJSON(&req); err != nil {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !s.limits.allow("login:"+email, 10, 15*time.Minute) || !s.limits.allow("login-ip:"+c.ClientIP(), 30, 15*time.Minute) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many attempts, try again in a few minutes"})
		return
	}
	u, err := s.auth.Authenticate(email, req.Password)
	if err != nil {
		log.Printf("Failed sign-in from %s", c.ClientIP())
		fail(c, err)
		return
	}
	if u.TwoFactor {
		token, err := s.auth.NewSession(u.ID, true)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		setCookie(c, pendingCookie, token, 5*time.Minute)
		c.JSON(http.StatusOK, gin.H{"requires_2fa": true})
		return
	}
	if s.signIn(c, u.ID) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

func (s *Server) handleVerify2FA(c *gin.Context) {
	var req struct {
		Code string `json:"code"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	token, err := s.auth.VerifySecondFactor(cookie(c, pendingCookie), req.Code)
	if err != nil {
		fail(c, err)
		return
	}
	setCookie(c, pendingCookie, "", 0)
	setCookie(c, sessionCookie, token, auth.SessionTTL)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleLogout(c *gin.Context) {
	s.auth.EndSession(cookie(c, sessionCookie))
	setCookie(c, sessionCookie, "", 0)
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// --- Account and users -------------------------------------------------------

func (s *Server) handleChangePassword(c *gin.Context) {
	var req struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	u := user(c)
	if _, err := s.auth.Authenticate(u.Email, req.Current); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "current password is wrong"})
		return
	}
	if err := s.auth.SetPassword(u.ID, req.New, cookie(c, sessionCookie)); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleBegin2FA(c *gin.Context) {
	if user(c).TwoFactor {
		c.JSON(http.StatusBadRequest, gin.H{"error": "two-factor is already on"})
		return
	}
	secret, url, err := s.auth.BeginTOTP(user(c))
	if err != nil {
		fail(c, err)
		return
	}
	qr, err := qrDataURL(url)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"secret": secret, "qr": qr})
}

func (s *Server) handleEnable2FA(c *gin.Context) {
	var req struct {
		Code string `json:"code"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	codes, err := s.auth.ConfirmTOTP(user(c).ID, req.Code)
	if err != nil {
		// Not 401: the user is signed in, only the code is wrong.
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"backup_codes": codes})
}

func (s *Server) handleDisable2FA(c *gin.Context) {
	var req struct {
		Password string `json:"password"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	if _, err := s.auth.Authenticate(user(c).Email, req.Password); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "password is wrong"})
		return
	}
	if err := s.auth.DisableTOTP(user(c).ID); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleUsers(c *gin.Context) {
	users, err := s.auth.Users()
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, users)
}

func (s *Server) handleCreateUser(c *gin.Context) {
	var req credentials
	if err := c.BindJSON(&req); err != nil {
		return
	}
	u, err := s.auth.Create(req.Name, req.Email, req.Password)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, u)
}

func (s *Server) handleDeleteUser(c *gin.Context) {
	id, _ := strconv.ParseInt(c.Param("id"), 10, 64)
	if id == user(c).ID {
		c.JSON(http.StatusBadRequest, gin.H{"error": "you cannot delete your own account"})
		return
	}
	if err := s.auth.Delete(id); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (s *Server) handleUserPassword(c *gin.Context) {
	id, _ := strconv.ParseInt(c.Param("id"), 10, 64)
	var req struct {
		Password string `json:"password"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	if _, err := s.auth.User(id); err != nil {
		fail(c, err)
		return
	}
	keep := ""
	if id == user(c).ID {
		keep = cookie(c, sessionCookie)
	}
	if err := s.auth.SetPassword(id, req.Password, keep); err != nil {
		fail(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// --- Single sign-on ----------------------------------------------------------

func publicBase(c *gin.Context) string {
	scheme := "http"
	if secure(c) {
		scheme = "https"
	}
	return scheme + "://" + c.Request.Host
}

func (s *Server) oauth(ctx context.Context, c *gin.Context) (*oauth2.Config, *oidc.Provider, error) {
	sso := s.config().SSO
	provider, err := oidc.NewProvider(ctx, sso.Issuer)
	if err != nil {
		return nil, nil, err
	}
	return &oauth2.Config{
		ClientID:     sso.ClientID,
		ClientSecret: sso.ClientSecret,
		Endpoint:     provider.Endpoint(),
		RedirectURL:  publicBase(c) + "/sso/callback",
		Scopes:       []string{oidc.ScopeOpenID, "email", "profile"},
	}, provider, nil
}

func (s *Server) handleSSOLogin(c *gin.Context) {
	if !s.ssoEnabled() {
		c.JSON(http.StatusBadRequest, gin.H{"error": "single sign-on is not configured"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	cfg, _, err := s.oauth(ctx, c)
	if err != nil {
		log.Printf("SSO discovery failed: %v", err)
		c.JSON(http.StatusBadGateway, gin.H{"error": "could not reach the identity provider"})
		return
	}
	raw := make([]byte, 24)
	rand.Read(raw)
	state := base64.RawURLEncoding.EncodeToString(raw)
	verifier := oauth2.GenerateVerifier()
	setCookie(c, ssoCookie, state+"."+verifier, 10*time.Minute)
	c.JSON(http.StatusOK, gin.H{"url": cfg.AuthCodeURL(state, oauth2.S256ChallengeOption(verifier))})
}

func (s *Server) handleSSOCallback(c *gin.Context) {
	var req struct {
		Code  string `json:"code"`
		State string `json:"state"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	state, verifier, ok := strings.Cut(cookie(c, ssoCookie), ".")
	setCookie(c, ssoCookie, "", 0)
	if !s.ssoEnabled() || !ok || req.State == "" || req.State != state || req.Code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "sign-in expired, try again"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 15*time.Second)
	defer cancel()
	refused := func(err error) {
		log.Printf("SSO sign-in failed: %v", err)
		c.JSON(http.StatusUnauthorized, gin.H{"error": "single sign-on failed"})
	}
	cfg, provider, err := s.oauth(ctx, c)
	if err != nil {
		refused(err)
		return
	}
	token, err := cfg.Exchange(ctx, req.Code, oauth2.VerifierOption(verifier))
	if err != nil {
		refused(err)
		return
	}
	raw, _ := token.Extra("id_token").(string)
	id, err := provider.Verifier(&oidc.Config{ClientID: cfg.ClientID}).Verify(ctx, raw)
	if err != nil {
		refused(err)
		return
	}
	var claims struct {
		Email         string `json:"email"`
		EmailVerified *bool  `json:"email_verified"`
	}
	if err := id.Claims(&claims); err != nil || claims.Email == "" || (claims.EmailVerified != nil && !*claims.EmailVerified) {
		refused(errors.New("no verified email in the ID token"))
		return
	}
	u, err := s.auth.ByEmail(claims.Email)
	if err != nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "there is no account for " + claims.Email})
		return
	}
	if s.signIn(c, u.ID) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}
