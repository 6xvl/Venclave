package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestStepLogShowsEachStep(t *testing.T) {
	defer func(was bool) { adminPart = was }(adminPart)
	adminPart = false
	t.Setenv("APPDATA", t.TempDir())
	t.Setenv("VENCLAVE_TEST_NO_ACL", "1")
	p, _, _ := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if err := runTool("cmd", "somewhere", "/c", "exit 3"); err == nil {
		t.Fatal("a failing tool gave no error")
	}
	b, err := os.ReadFile(stepLogFile())
	if err != nil {
		t.Fatal(err)
	}
	rest := string(b)
	for _, want := range []string{"check app.asar", "back up app.asar", "prepare Claude.exe", "unpack app.asar", "swap in the unpacked app", "check the unpacked app", "write app.asar", "check the result", "run cmd /c exit 3", "cmd: FAILED: "} {
		i := strings.Index(rest, want)
		if i < 0 {
			t.Fatalf("%q is missing or out of order in:\n%s", want, b)
		}
		rest = rest[i+len(want):]
	}
}

func TestAdminPartNeverLogsToTheUsersFolder(t *testing.T) {
	user, windows := t.TempDir(), t.TempDir()
	t.Setenv("APPDATA", user)
	t.Setenv("SystemRoot", windows)
	defer func(was bool) { adminPart = was }(adminPart)
	adminPart = true
	logStep("no folder yet, so no log and no crash")
	if err := os.Mkdir(filepath.Join(windows, "Logs"), 0o755); err != nil {
		t.Fatal(err)
	}
	logStep("hello")
	if left, _ := os.ReadDir(user); len(left) != 0 {
		t.Fatal("the administrator part wrote to the user's folder")
	}
	if b, _ := os.ReadFile(filepath.Join(windows, "Logs", "Venclave-install.log")); !strings.Contains(string(b), "hello") {
		t.Fatal("the administrator part has no log")
	}
}

func TestElevatedMatchesWindows(t *testing.T) {
	out, err := exec.Command("powershell", "-NoProfile", "-Command", "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)").Output()
	if err != nil {
		t.Skip("no PowerShell")
	}
	if got := strings.TrimSpace(string(out)) == "True"; got != elevated() {
		t.Fatalf("Windows says administrator: %v, elevated() says %v", got, elevated())
	}
}
