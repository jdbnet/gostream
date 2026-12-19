//go:build !linux

package storage

import "os"

func dropFileCache(f *os.File) {}
