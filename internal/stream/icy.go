package stream

import (
	"io"
	"strings"
)

const StreamMetaInt = 16000

// ICYWriter inserts Shoutcast metadata every metaInt audio bytes.
type ICYWriter struct {
	w       io.Writer
	metaInt int
	left    int
	title   string
}

func NewICYWriter(w io.Writer, metaInt int) *ICYWriter {
	if metaInt < 1 {
		metaInt = StreamMetaInt
	}
	return &ICYWriter{w: w, metaInt: metaInt, left: metaInt}
}

func (w *ICYWriter) SetTitle(title string) {
	w.title = title
}

func (w *ICYWriter) Write(p []byte) (int, error) {
	written := 0
	for len(p) > 0 {
		n := min(len(p), w.left)
		if _, err := w.w.Write(p[:n]); err != nil {
			return written, err
		}
		written += n
		p = p[n:]
		w.left -= n
		if w.left == 0 {
			if _, err := w.w.Write(icyMeta(w.title)); err != nil {
				return written, err
			}
			w.left = w.metaInt
		}
	}
	return written, nil
}

func icyMeta(title string) []byte {
	if title == "" {
		return []byte{0}
	}
	title = strings.ReplaceAll(title, "'", " ")
	payload := "StreamTitle='" + title + "';"
	n := (len(payload) + 15) / 16
	if n > 255 {
		n = 255
		payload = payload[:n*16]
	}
	out := make([]byte, 1+n*16)
	out[0] = byte(n)
	copy(out[1:], payload)
	return out
}
