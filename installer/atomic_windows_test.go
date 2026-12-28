package main

import (
	"fmt"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"syscall"
	"testing"
)

func TestAtomicRestrictedInheritance(t *testing.T) {
	dir := t.TempDir()
	u, err := user.Current()
	if err != nil {
		t.Fatal(err)
	}
	sid := "*" + u.Uid
	acl := func(path string, args ...string) {
		out, err := exec.Command("icacls", append([]string{path}, args...)...).CombinedOutput()
		if err != nil {
			t.Fatalf("icacls: %v: %s", err, out)
		}
	}
	defer acl(dir, "/grant", sid+":(OI)(CI)F")
	// Allow creation in this directory, but only read access on new files.
	acl(dir, "/inheritance:r", "/grant", sid+":(RX,W,D,WDAC)", sid+":(OI)(IO)RX")
	src := filepath.Join(t.TempDir(), "source")
	if err := os.WriteFile(src, []byte("new"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"write", "copy", "runtime"} {
		path := filepath.Join(dir, kind+" tést.bin")
		if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
		acl(path, "/grant", sid+":F")
		switch kind {
		case "write":
			err = atomicWriteFile(path, []byte("new"), 0600)
		case "copy":
			err = atomicCopyFile(src, path, 0600)
		case "runtime":
			err = writeFile(path, []byte("new"))
		}
		if err != nil {
			t.Fatal(err)
		}
		if b, err := os.ReadFile(path); err != nil || string(b) != "new" {
			t.Fatalf("read %q: %v", b, err)
		}
	}

}
func TestAtomicLockedDestination(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "held.bin")
	if err := os.WriteFile(path, []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := atomicWriteFile(path, []byte("new"), 0600); err == nil {
		t.Fatal("replaced locked file")
	}
	if b, err := os.ReadFile(path); err != nil || string(b) != "old" {
		t.Fatalf("read %q: %v", b, err)
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 1 {
		t.Fatalf("leftovers: %v, %v", files, err)
	}
}

func TestPlainRename(t *testing.T) {
	err := fmt.Errorf("replace full path: %w", &os.LinkError{Op: "rename", Old: "private-temp", New: filepath.Join("private", "sample.exe"), Err: syscall.ERROR_ACCESS_DENIED})
	if got, want := plain(err), "Couldn't replace sample.exe. "+syscall.ERROR_ACCESS_DENIED.Error(); got != want {
		t.Fatal(got)
	}
}
