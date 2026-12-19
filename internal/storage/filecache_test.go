package storage

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

func TestUncachedReadReturnsFullFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "track.mp3")
	want := make([]byte, dropCacheEvery+1024)
	for i := range want {
		want[i] = byte(i)
	}
	if err := os.WriteFile(path, want, 0644); err != nil {
		t.Fatal(err)
	}

	file, err := openUncached(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if len(got) != len(want) {
		t.Fatalf("read %d bytes, want %d", len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("byte %d: got %d want %d", i, got[i], want[i])
		}
	}
}

func TestDropPathCacheReleasesLinuxPages(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("page cache advice is Linux-only")
	}
	if _, err := exec.LookPath("fincore"); err != nil {
		t.Skip("fincore is not installed")
	}

	// t.TempDir is often tmpfs, and tmpfs ignores DONTNEED because those pages are the file.
	dir, err := os.MkdirTemp(".", "cachetest-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	path := filepath.Join(dir, "track.mp3")
	payload := make([]byte, 1<<20)
	if err := os.WriteFile(path, payload, 0644); err != nil {
		t.Fatal(err)
	}
	file, err := os.OpenFile(path, os.O_RDWR, 0644)
	if err != nil {
		t.Fatal(err)
	}
	if err := file.Sync(); err != nil {
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.ReadFile(path); err != nil {
		t.Fatal(err)
	}
	if cached := fincoreBytes(t, path); cached < 1<<19 {
		t.Fatalf("expected the file to be cached, got %d bytes", cached)
	}

	dropPathCache(path)
	if cached := fincoreBytes(t, path); cached > 64<<10 {
		t.Fatalf("expected cache to drop, still holding %d bytes", cached)
	}
}

func TestDropWrittenCacheFlushesDirtyPages(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("page cache advice is Linux-only")
	}
	if _, err := exec.LookPath("fincore"); err != nil {
		t.Skip("fincore is not installed")
	}

	dir, err := os.MkdirTemp(".", "cachetest-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	path := filepath.Join(dir, "rewritten.mp3")
	if err := os.WriteFile(path, make([]byte, 1<<20), 0644); err != nil {
		t.Fatal(err)
	}
	if cached := fincoreBytes(t, path); cached < 1<<19 {
		t.Fatalf("expected dirty write to be cached, got %d bytes", cached)
	}

	dropWrittenCache(path)
	if cached := fincoreBytes(t, path); cached > 64<<10 {
		t.Fatalf("expected written cache to drop, still holding %d bytes", cached)
	}
}

func fincoreBytes(t *testing.T, path string) int {
	t.Helper()
	out, err := exec.Command("fincore", "-b", "-n", "-o", "RES", path).Output()
	if err != nil {
		t.Fatal(err)
	}
	n, err := strconv.Atoi(strings.TrimSpace(string(out)))
	if err != nil {
		t.Fatalf("fincore output %q: %v", out, err)
	}
	return n
}
