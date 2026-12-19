package storage

import "os"

const dropCacheEvery = 256 << 10

// cachedFile reads a media file and asks the kernel to forget pages already consumed.
// Docker counts that page cache against the container memory limit.
type cachedFile struct {
	*os.File
	unreadDrop int
}

func openUncached(path string) (*cachedFile, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	return &cachedFile{File: file}, nil
}

func (f *cachedFile) Read(p []byte) (int, error) {
	n, err := f.File.Read(p)
	f.unreadDrop += n
	if f.unreadDrop >= dropCacheEvery {
		dropFileCache(f.File)
		f.unreadDrop = 0
	}
	return n, err
}

func (f *cachedFile) Close() error {
	dropFileCache(f.File)
	return f.File.Close()
}

func dropPathCache(path string) {
	if path == "" {
		return
	}
	file, err := os.Open(path)
	if err != nil {
		return
	}
	dropFileCache(file)
	_ = file.Close()
}

// dropWrittenCache flushes a rewritten file first. The kernel will not discard dirty pages.
func dropWrittenCache(path string) {
	if path == "" {
		return
	}
	file, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		dropPathCache(path)
		return
	}
	_ = file.Sync()
	dropFileCache(file)
	_ = file.Close()
}
