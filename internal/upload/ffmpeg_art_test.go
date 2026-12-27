package upload

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestNormalizeAudioKeepsCoverArt(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	dir := t.TempDir()
	cover := filepath.Join(dir, "cover.jpg")
	in := filepath.Join(dir, "in.mp3")
	out := filepath.Join(dir, "out.mp3")
	for _, args := range [][]string{
		{"-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", cover},
		{"-f", "lavfi", "-i", "sine=duration=2", "-i", cover, "-map", "0:a", "-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic", "-id3v2_version", "3", in},
	} {
		if output, err := exec.Command("ffmpeg", args...).CombinedOutput(); err != nil {
			t.Fatalf("fixture: %v\n%s", err, output)
		}
	}
	if err := NormalizeAudio(in, out); err != nil {
		t.Fatal(err)
	}
	art := filepath.Join(dir, "art.jpg")
	if err := ExtractArtwork(out, art); err != nil {
		t.Fatalf("no cover art in output: %v", err)
	}
	if info, err := os.Stat(art); err != nil || info.Size() == 0 {
		t.Fatalf("empty cover art: %v", err)
	}
}
