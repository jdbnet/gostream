package api

import (
	"context"
	"embed"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gostream/internal/auth"
	"gostream/internal/config"
)

func testServer(t *testing.T) *Server {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	cfg := config.DefaultConfig()
	cfg.Database.Path = filepath.Join(dir, "gostream.db")
	cfg.Storage.LocalPath = filepath.Join(dir, "media")
	cfg.Storage.TracksPath = filepath.Join(dir, "media", "tracks")
	cfg.Storage.JinglesPath = filepath.Join(dir, "media", "jingles")
	cfg.Storage.ArtworkPath = filepath.Join(dir, "media", "artworks")
	cfg.Icecast.Port = 1
	accounts, err := auth.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	s := NewServer(cfg, accounts, embed.FS{})
	t.Cleanup(func() { s.Shutdown(); accounts.Close() })
	return s
}

func call(s *Server, method, path, body string, cookies []*http.Cookie, headers ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	for _, c := range cookies {
		req.AddCookie(c)
	}
	w := httptest.NewRecorder()
	s.router.ServeHTTP(w, req)
	return w
}

func TestEverythingPrivateNeedsSignIn(t *testing.T) {
	s := testServer(t)
	public := map[string]bool{
		"/api/status": true, "/api/auth/me": true, "/api/auth/setup": true, "/api/auth/login": true,
		"/api/auth/verify-2fa": true, "/api/auth/logout": true, "/api/auth/sso/login": true,
		"/api/auth/sso/callback": true, "/api/public/station": true, "/api/public/search": true,
		"/api/public/request": true, "/api/artwork": true, "/stream": true,
	}
	for _, route := range s.router.Routes() {
		if public[route.Path] {
			continue
		}
		path := strings.NewReplacer(":id", "1", ":uid", "1", ":trackId", "1").Replace(route.Path)
		if w := call(s, route.Method, path, "{}", nil); w.Code != http.StatusUnauthorized {
			t.Errorf("%s %s answered %d without a session", route.Method, route.Path, w.Code)
		}
	}
}

func TestSetupSignInAndPublicBoundaries(t *testing.T) {
	s := testServer(t)
	w := call(s, "POST", "/api/auth/setup", `{"name":"A","email":"a@example.com","password":"correct horse battery"}`, nil)
	if w.Code != 200 {
		t.Fatalf("setup: %d %s", w.Code, w.Body)
	}
	cookies := w.Result().Cookies()
	if w := call(s, "GET", "/api/playlists", "", cookies); w.Code != 200 {
		t.Fatalf("signed in: %d %s", w.Code, w.Body)
	}
	if w := call(s, "POST", "/api/stream/skip", "", cookies, "Sec-Fetch-Site", "cross-site"); w.Code != http.StatusForbidden {
		t.Fatalf("cross-site post: %d", w.Code)
	}
	if w := call(s, "POST", "/api/auth/setup", `{"name":"B","email":"b@example.com","password":"correct horse battery"}`, nil); w.Code != http.StatusConflict {
		t.Fatalf("second setup: %d", w.Code)
	}
	if w := call(s, "GET", "/api/status", "", nil); strings.Contains(w.Body.String(), "queue") {
		t.Fatalf("anonymous status leaks the queue: %s", w.Body)
	}
	if w := call(s, "GET", "/api/artwork?key=tracks/secret.mp3", "", nil); w.Code != http.StatusBadRequest {
		t.Fatalf("artwork must not serve audio: %d", w.Code)
	}
	if w := call(s, "POST", "/api/public/request", `{"track_id":1}`, nil); w.Code != http.StatusForbidden {
		t.Fatalf("requests are off by default: %d", w.Code)
	}
	if w := call(s, "GET", "/api/config", "", cookies); strings.Contains(w.Body.String(), "hackme") {
		t.Fatal("config leaks the source password")
	}
	call(s, "POST", "/api/auth/logout", "", cookies)
	if w := call(s, "GET", "/api/playlists", "", cookies); w.Code != http.StatusUnauthorized {
		t.Fatalf("after logout: %d", w.Code)
	}
}

func TestStreamMountIsPublic(t *testing.T) {
	s := testServer(t)
	w := call(s, "HEAD", "/stream", "", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("HEAD /stream: %d %s", w.Code, w.Body)
	}
	if got := w.Header().Get("Content-Type"); got != "audio/mpeg" {
		t.Fatalf("content type %q", got)
	}
	w = call(s, "HEAD", "/stream", "", nil, "Icy-MetaData", "1")
	if w.Header().Get("icy-metaint") == "" {
		t.Fatal("ICY clients should get icy-metaint")
	}

	ts := httptest.NewServer(s.router)
	defer ts.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL+"/stream", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /stream: %d", resp.StatusCode)
	}
	if got := resp.Header.Get("Content-Type"); got != "audio/mpeg" {
		t.Fatalf("GET content type %q", got)
	}
	buf := make([]byte, 64)
	n, _ := resp.Body.Read(buf)
	body := string(buf[:n])
	if strings.Contains(strings.ToLower(body), "<!doctype") || strings.Contains(body, "<html") {
		t.Fatalf("GET /stream served the app shell: %q", body)
	}
}
