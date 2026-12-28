package main

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

// The user's own lines in config.json outlive an install, and a file with a mistake is left as it is.
func TestConfigIsKept(t *testing.T) {
	t.Setenv("APPDATA", t.TempDir())
	if err := os.MkdirAll(venclaveDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	put := func(s string) {
		if err := os.WriteFile(configFile(), []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	put(`{"blood":"C:\\Tools\\blood.exe"}`)
	removeRuntime()
	cfg, err := readConfig()
	if err != nil {
		t.Fatal(err)
	}
	if err := writeConfig(cfg, "node.exe"); err != nil {
		t.Fatal(err)
	}
	if cfg, err = readConfig(); err != nil || cfg["blood"] != `C:\Tools\blood.exe` || cfg["nodePath"] != "node.exe" {
		t.Fatal(cfg, err)
	}
	put(`{"blood":"C:\Tools"}`)
	if _, err := readConfig(); err == nil {
		t.Fatal("a mistake went unnoticed")
	}
}

// A file Claude has loaded can't be written, only moved: an install while Claude runs has to cope.
func TestOpenFileIsReplaced(t *testing.T) {
	name := filepath.Join(t.TempDir(), "door.dll")
	if err := os.WriteFile(name, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	p, _ := syscall.UTF16PtrFromString(name)
	h, err := syscall.CreateFile(p, syscall.GENERIC_READ, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_DELETE, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(h)
	if os.WriteFile(name, []byte("new"), 0o644) == nil {
		t.Fatal("the file isn't held open, so this shows nothing")
	}
	if err := writeFile(name, []byte("new")); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(name); string(b) != "new" {
		t.Fatalf("still %q", b)
	}
}
