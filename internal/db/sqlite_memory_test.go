package db

import "testing"

func TestSQLiteUsesSmallCacheAndPool(t *testing.T) {
	database := openTestDB(t)
	if got := database.Stats().MaxOpenConnections; got != 4 {
		t.Fatalf("max open connections = %d, want 4", got)
	}

	var cacheSize int
	if err := database.Get(&cacheSize, "PRAGMA cache_size"); err != nil {
		t.Fatal(err)
	}
	if cacheSize != -512 {
		t.Fatalf("cache_size = %d, want -512", cacheSize)
	}

	var mmap int
	if err := database.Get(&mmap, "PRAGMA mmap_size"); err != nil {
		t.Fatal(err)
	}
	if mmap != 0 {
		t.Fatalf("mmap_size = %d, want 0", mmap)
	}
}
