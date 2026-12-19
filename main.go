package main

import (
	"embed"
	"fmt"
	"log"
	"os"
	"os/signal"
	"runtime"
	"runtime/debug"
	"syscall"

	"gostream/internal/api"
	"gostream/internal/auth"
	"gostream/internal/config"
)

//go:embed all:frontend/dist
var frontendFS embed.FS

func main() {
	limitMemory()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Failed to load config: %v", err)
	}
	dir, err := config.Dir()
	if err != nil {
		log.Fatalf("Failed to find the config directory: %v", err)
	}
	accounts, err := auth.Open(dir)
	if err != nil {
		log.Fatalf("Failed to open the account database: %v", err)
	}
	defer accounts.Close()

	if len(os.Args) > 1 {
		if os.Args[1] != "reset-password" || len(os.Args) != 3 {
			fmt.Fprintln(os.Stderr, "usage: gostream [reset-password <email>]")
			os.Exit(2)
		}
		password, err := accounts.Reset(os.Args[2])
		if err != nil {
			log.Fatalf("Could not reset the password: %v", err)
		}
		fmt.Printf("New password for %s: %s\nTwo-factor sign-in has been turned off for this account.\n", os.Args[2], password)
		return
	}

	log.Println("Starting GoStream...")
	if err := config.ApplyTimezone(cfg); err != nil {
		log.Printf("Warning: Failed to load timezone: %v", err)
	}

	server := api.NewServer(cfg, accounts, frontendFS)
	server.StartLibraryScanOnBoot()

	go func() {
		if err := server.Start(); err != nil {
			log.Fatalf("Server failed: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	log.Println("Shutting down GoStream...")
	server.Shutdown()
}

// limitMemory keeps a radio process from holding a desktop-sized runtime.
// Environment overrides still win so a large library scan can be given more room.
func limitMemory() {
	if os.Getenv("GOMAXPROCS") == "" && runtime.GOMAXPROCS(0) > 4 {
		runtime.GOMAXPROCS(4)
	}
	if os.Getenv("GOGC") == "" {
		debug.SetGCPercent(40)
	}
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(48 << 20)
	}
}
