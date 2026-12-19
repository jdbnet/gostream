package config

import "testing"

func TestEffectiveListenURLDefaultsToBuiltInStream(t *testing.T) {
	cfg := DefaultConfig()
	if got := cfg.EffectiveListenURL(); got != "/stream" {
		t.Fatalf("got %q", got)
	}
	cfg.Stream.ListenURL = "https://radio.example/live"
	if got := cfg.EffectiveListenURL(); got != "https://radio.example/live" {
		t.Fatalf("got %q", got)
	}
}

func TestMigrateIcecastEnabledKeepsOldConfigsOn(t *testing.T) {
	cfg := DefaultConfig()
	migrateIcecastEnabled([]byte("icecast:\n  host: localhost\n  port: 8000\n"), cfg)
	if !cfg.Icecast.Enabled {
		t.Fatal("old configs should keep sending to Icecast")
	}
	cfg = DefaultConfig()
	migrateIcecastEnabled([]byte("icecast:\n  enabled: false\n  host: localhost\n"), cfg)
	if cfg.Icecast.Enabled {
		t.Fatal("explicit false should stay off")
	}
	cfg = DefaultConfig()
	migrateIcecastEnabled([]byte("server:\n  port: 8080\n"), cfg)
	if cfg.Icecast.Enabled {
		t.Fatal("a config with no Icecast section should stay off")
	}
}
