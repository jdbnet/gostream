package stream

import (
	"bytes"
	"testing"
)

func TestICYWriterInsertsMetadata(t *testing.T) {
	var buf bytes.Buffer
	w := NewICYWriter(&buf, 4)
	w.SetTitle("Artist - Title")
	if _, err := w.Write([]byte("abcdefgh")); err != nil {
		t.Fatal(err)
	}
	got := buf.Bytes()
	if !bytes.HasPrefix(got, []byte("abcd")) {
		t.Fatalf("audio prefix %q", got)
	}
	if got[4] == 0 {
		t.Fatal("expected metadata after the first interval")
	}
	metaLen := int(got[4]) * 16
	if 5+metaLen > len(got) {
		t.Fatalf("short metadata block: %q", got)
	}
	meta := string(bytes.TrimRight(got[5:5+metaLen], "\x00"))
	if meta != "StreamTitle='Artist - Title';" {
		t.Fatalf("metadata %q", meta)
	}
	if string(got[5+metaLen:5+metaLen+4]) != "efgh" {
		t.Fatalf("second audio chunk %q", got[5+metaLen:])
	}
}

func TestICYMetaEmpty(t *testing.T) {
	if got := icyMeta(""); len(got) != 1 || got[0] != 0 {
		t.Fatalf("%v", got)
	}
}
