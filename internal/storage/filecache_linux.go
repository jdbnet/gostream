//go:build linux

package storage

import (
	"os"
	"runtime"
	"syscall"
)

const fadvDontNeed = 4

func dropFileCache(f *os.File) {
	if f == nil {
		return
	}
	// fadvise64(fd, offset, len, advice). len 0 means through the end of the file.
	_, _, _ = syscall.Syscall6(syscall.SYS_FADVISE64, f.Fd(), 0, 0, uintptr(fadvDontNeed), 0, 0)
	runtime.KeepAlive(f)
}
