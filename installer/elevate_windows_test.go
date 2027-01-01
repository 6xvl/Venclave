package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

// The administrator part of TestReasonComesBack is this program again.
func TestMain(m *testing.M) {
	if len(os.Args) == 2 && os.Args[1] == "--fail-as-admin" {
		logStep(reasonMark+"%s", plain(&os.PathError{Op: "open", Path: `C:\x\app.asar`, Err: syscall.ERROR_ACCESS_DENIED}))
		os.Exit(1)
	}
	os.Exit(m.Run())
}

func TestPlainSaysWhatToDo(t *testing.T) {
	file := func(code syscall.Errno) error {
		return fmt.Errorf("back up: %w", &os.PathError{Op: "open", Path: `C:\x\app.asar`, Err: code})
	}
	cases := []struct {
		err  error
		want string
	}{
		{file(syscall.ERROR_ACCESS_DENIED), "Windows blocked the change"},
		{file(32), "Claude is still in use"},
		{file(112), "The disk is full"},
		{file(225), "Your antivirus blocked Venclave CC"},
		{file(1), "Something went wrong"},
		{fmt.Errorf("%w: %w", errNotStarted, errCancelled), "Choose Yes"},
		{&toolError{tool: "takeown", path: `C:\x\claude.exe`, out: "FEHLER: Zugriff verweigert", err: errors.New("exit status 1")}, "Windows blocked the change"},
		{fmt.Errorf("_app.asar backup is invalid: %w", errClaudeDamaged), "Reinstall Claude"},
		{errors.New("asar entry a.js failed its integrity hash"), "Something went wrong"},
		{errClaudeNotFound, errClaudeNotFound.Error()},
	}
	for _, c := range cases {
		if got := plain(c.err); !strings.Contains(got, c.want) {
			t.Errorf("%v: got %q, want %q in it", c.err, got, c.want)
		} else if strings.Contains(got, "asar") || strings.Contains(got, ".exe") || strings.Contains(got, `\`) {
			t.Errorf("a file name got into the window: %q", got)
		}
	}
}

func TestOtherAccountIsRefused(t *testing.T) {
	me := processUser()
	if me == nil {
		t.Fatal("this process has no user")
	}
	admins, err := syscall.StringToSid("S-1-5-32-544")
	if err != nil {
		t.Fatal(err)
	}
	if err := accountProblem(me, admins); err != errWrongAccount {
		t.Fatalf("setup under another account was let through: %v", err)
	}
	for _, pair := range [][2]*syscall.SID{{me, me}, {nil, me}, {me, nil}} {
		if err := accountProblem(pair[0], pair[1]); err != nil {
			t.Fatalf("refused without a reason: %v", err)
		}
	}
	if err := wrongAccount(); err != nil {
		t.Fatalf("refused the person who is signed in: %v", err)
	}
}

// Windows asks for administrator rights here, so it only runs when told to.
func TestReasonComesBack(t *testing.T) {
	if os.Getenv("VENCLAVE_TEST_ADMIN") != "1" {
		t.Skip("set VENCLAVE_TEST_ADMIN=1")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	pid, code, err := runAsAdmin(exe, "--fail-as-admin")
	if err != nil || code != 1 {
		t.Fatalf("code %d, %v", code, err)
	}
	if got := adminReason(pid); !strings.HasPrefix(got, "Windows blocked the change") {
		t.Fatalf("the reason got lost: %q", got)
	}
}

// Claude's folder as Windows makes it: SYSTEM owns it and administrators can only read.
func TestApplyOnWindowsOwnPermissions(t *testing.T) {
	if !elevated() {
		t.Skip("needs administrator rights")
	}
	p, original, _ := newAsarFixture(t)
	t.Setenv("VENCLAVE_TEST_NO_ACL", "")
	app := filepath.Dir(p.exe)
	icacls := func(args ...string) {
		if out, err := exec.Command("icacls", args...).CombinedOutput(); err != nil {
			t.Fatalf("icacls %v: %v %s", args, err, out)
		}
	}
	t.Cleanup(func() { _ = grantTree(app) })
	icacls(app, "/setowner", "*S-1-5-18", "/T")
	icacls(app, "/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)RX", "*S-1-5-32-545:(OI)(CI)RX")
	if err := os.WriteFile(p.asar, nil, 0o644); !errors.Is(err, os.ErrPermission) {
		t.Fatalf("the folder isn't protected, so this proves nothing: %v", err)
	}
	for round := 1; round <= 2; round++ {
		if err := applyAsarAt(p); err != nil {
			t.Fatalf("install %d: %v", round, err)
		}
	}
	if !asarAppliedAt(p) {
		t.Fatal("installed, but not in place")
	}
	if err := restoreAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if now, err := os.ReadFile(p.asar); err != nil || string(now) != string(original) {
		t.Fatalf("the original did not come back: %v", err)
	}
}
