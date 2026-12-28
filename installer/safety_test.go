package main

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func newAsarFixture(t *testing.T) (asarPaths, []byte, string) {
	t.Helper()
	t.Setenv("VENCLAVE_TEST_NO_ACL", "1")
	dir := t.TempDir()
	app := filepath.Join(dir, "app")
	res := filepath.Join(app, "resources")
	if err := os.MkdirAll(filepath.Join(res, "app.asar.unpacked"), 0o755); err != nil {
		t.Fatal(err)
	}
	asarPath := filepath.Join(res, "app.asar")
	writeTestAsar(t, asarPath, map[string][]byte{
		"package.json": []byte(`{"name":"test","main":"old.js"}`),
		"old.js":       bytes.Repeat([]byte("x"), 120*1024),
	})
	original, err := os.ReadFile(asarPath)
	if err != nil {
		t.Fatal(err)
	}
	origHash, err := asarHeaderHash(asarPath)
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(app, "Claude.exe")
	if err := os.WriteFile(exe, []byte("EXE-"+origHash+"-END"), 0o644); err != nil {
		t.Fatal(err)
	}
	p := asarPaths{
		res: res, exe: exe, asar: asarPath,
		backup: filepath.Join(res, "_app.asar"), extracted: filepath.Join(res, "_app"),
		unpacked: filepath.Join(res, "app.asar.unpacked"), legacyUnpacked: filepath.Join(res, "_app.asar.unpacked"),
	}
	return p, original, origHash
}

func TestApplyRecoversInterruptedExePatch(t *testing.T) {
	p, original, origHash := newAsarFixture(t)
	stub, err := buildStubAsar(p.asar, asarIndexJS)
	if err != nil {
		t.Fatal(err)
	}
	stubHash, err := asarHeaderHashBytes(stub)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.exe, []byte("EXE-"+stubHash+"-END"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	backup, _ := os.ReadFile(p.backup)
	if !bytes.Equal(backup, original) {
		t.Fatal("original backup changed")
	}
	if !validStubAsar(p.asar) || !exeContainsHash(p.exe, stubHash) || !extractedAppValid(p.extracted) {
		t.Fatal("interrupted apply was not repaired")
	}
	if !exeContainsHash(p.exe, origHash) && !exeContainsHash(p.exe, stubHash) {
		t.Fatal("exe hash was not normalized")
	}
}

func TestApplyReplacesPartialBackup(t *testing.T) {
	p, original, _ := newAsarFixture(t)
	if err := os.WriteFile(p.backup, []byte("partial"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	backup, _ := os.ReadFile(p.backup)
	if !bytes.Equal(backup, original) {
		t.Fatal("partial backup was not replaced")
	}
}

func TestRestoreMissingBackupKeepsExtracted(t *testing.T) {
	p, _, _ := newAsarFixture(t)
	stub, err := buildStubAsar(p.asar, asarIndexJS)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.asar, stub, 0o644); err != nil {
		t.Fatal(err)
	}
	stubHash, _ := asarHeaderHashBytes(stub)
	if err := os.WriteFile(p.exe, []byte("EXE-"+stubHash+"-END"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(p.extracted, 0o755); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(p.extracted, "keep.txt")
	if err := os.WriteFile(marker, []byte("keep"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restoreAsarAt(p); err == nil {
		t.Fatal("restore without a backup succeeded")
	}
	if _, err := os.Stat(marker); err != nil {
		t.Fatal("restore without a backup deleted extracted files")
	}
	if !exeContainsHash(p.exe, stubHash) {
		t.Fatal("restore without a backup changed the exe")
	}
}

func TestRestoreCorruptAsarFromBackup(t *testing.T) {
	p, original, origHash := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.asar, bytes.Repeat([]byte("corrupt"), 20000), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restoreAsarAt(p); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(p.asar)
	if !bytes.Equal(got, original) {
		t.Fatal("backup was not restored over corrupt app.asar")
	}
	if !exeContainsHash(p.exe, origHash) {
		t.Fatal("exe hash was not restored")
	}
}

func TestRestoreRepairsInterruptedUpdatedExe(t *testing.T) {
	p, _, _ := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	oldStub, err := buildStubAsar(p.backup, asarIndexJS)
	if err != nil {
		t.Fatal(err)
	}
	oldStubHash, err := asarHeaderHashBytes(oldStub)
	if err != nil {
		t.Fatal(err)
	}
	second := writeFakeAsarWithMarker(t, p.asar, "second")
	newHash, err := asarHeaderHash(p.asar)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.exe, []byte("EXE-"+oldStubHash+"-END"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restoreAsarAt(p); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(p.asar)
	if !bytes.Equal(got, second) {
		t.Fatal("updated original app.asar was overwritten")
	}
	if !exeContainsHash(p.exe, newHash) {
		t.Fatal("exe hash was not repaired to the updated original")
	}
}

func TestAsarAppliedRejectsMismatchedExe(t *testing.T) {
	p, _, origHash := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if !asarAppliedAt(p) {
		t.Fatal("valid applied state was not recognized")
	}
	if err := os.WriteFile(p.exe, []byte("EXE-"+origHash+"-END"), 0o644); err != nil {
		t.Fatal(err)
	}
	if asarAppliedAt(p) {
		t.Fatal("mismatched exe was reported as applied")
	}
}

func TestApplyUsesValidBackupWhenOriginalIsTruncated(t *testing.T) {
	p, original, _ := newAsarFixture(t)
	if err := os.WriteFile(p.backup, original, 0o644); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(p.asar)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.asar, data[:len(data)-100], 0o644); err != nil {
		t.Fatal(err)
	}
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	backup, _ := os.ReadFile(p.backup)
	if !bytes.Equal(backup, original) {
		t.Fatal("known-good backup was overwritten")
	}
	extracted, err := os.ReadFile(filepath.Join(p.extracted, "old.js"))
	if err != nil || !bytes.Equal(extracted, bytes.Repeat([]byte("x"), 120*1024)) {
		t.Fatalf("truncated original was extracted: %v", err)
	}
}

func TestApplyRejectsTruncatedOriginalWithoutBackup(t *testing.T) {
	p, _, _ := newAsarFixture(t)
	data, err := os.ReadFile(p.asar)
	if err != nil {
		t.Fatal(err)
	}
	truncated := data[:len(data)-100]
	if err := os.WriteFile(p.asar, truncated, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := applyAsarAt(p); err == nil {
		t.Fatal("truncated original was accepted")
	}
	got, _ := os.ReadFile(p.asar)
	if !bytes.Equal(got, truncated) {
		t.Fatal("truncated original was modified on failure")
	}
}

func TestRestoreRejectsTruncatedBackup(t *testing.T) {
	p, original, _ := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.backup, original[:len(original)-100], 0o644); err != nil {
		t.Fatal(err)
	}
	if err := restoreAsarAt(p); err == nil {
		t.Fatal("truncated backup was accepted")
	}
	if _, err := os.Stat(filepath.Join(p.extracted, "old.js")); err != nil {
		t.Fatal("extracted app was removed after rejecting backup")
	}
}

func TestQuoteArg(t *testing.T) {
	if got := quoteArg(`C:\Program Files\Venclave`); got != `"C:\Program Files\Venclave"` {
		t.Fatalf("unexpected quote: %s", got)
	}
	if got := quoteArg(`C:\Venclave`); got != `C:\Venclave` {
		t.Fatalf("unexpected quote: %s", got)
	}
}

func TestAsarAppliedRejectsInvalidBackupAndExtract(t *testing.T) {
	p, _, _ := newAsarFixture(t)
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(p.extracted, "old.js"), []byte("short"), 0o644); err != nil {
		t.Fatal(err)
	}
	if asarAppliedAt(p) {
		t.Fatal("incomplete extracted app was reported as applied")
	}
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	backup, err := os.ReadFile(p.backup)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p.backup, backup[:len(backup)-100], 0o644); err != nil {
		t.Fatal(err)
	}
	if asarAppliedAt(p) {
		t.Fatal("truncated backup was reported as applied")
	}
}

func TestClaudeLookupDistinguishesAbsentAndIncomplete(t *testing.T) {
	if _, _, err := claudeFromLocation("__NONE__"); !errors.Is(err, errClaudeNotFound) {
		t.Fatal("empty AppX result was not treated as not found")
	}
	loc := t.TempDir()
	if err := os.MkdirAll(filepath.Join(loc, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := claudeFromLocation(loc); err == nil || errors.Is(err, errClaudeNotFound) {
		t.Fatal("incomplete package was treated as absent")
	}
}

func TestRepairErrorUsesUserData(t *testing.T) {
	t.Setenv("APPDATA", t.TempDir())
	recordRepairError(errors.New("repair failed"))
	data, err := os.ReadFile(asarRepairErrorFile())
	if err != nil || string(data) != "repair failed" {
		t.Fatalf("error was not written to Venclave data: %v %q", err, data)
	}
	recordRepairError(nil)
	if _, err := os.Stat(asarRepairErrorFile()); !os.IsNotExist(err) {
		t.Fatal("repair error was not cleared")
	}
}

func TestRemoveHelperTargetRefusesDirectory(t *testing.T) {
	path := filepath.Join(t.TempDir(), "VenclaveInstaller.exe")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := removeHelperTarget(path); err == nil {
		t.Fatal("directory target was removed")
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal("directory target was touched")
	}
}

func TestClaudePathMatchesRegisteredLocations(t *testing.T) {
	locations := []string{
		`C:\Program Files\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc`,
		`D:\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc`,
	}
	if !claudePathMatchesLocations(`D:\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe`, locations) {
		t.Fatal("registered secondary-drive Claude path was not matched")
	}
	if claudePathMatchesLocations(`C:\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe`, locations) {
		t.Fatal("unregistered path matched registered locations")
	}
}

func TestValidClaudeExePath(t *testing.T) {
	if !validClaudeExePath(`C:\Program Files\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe`) {
		t.Fatal("valid Store Claude path was rejected")
	}
	if !validClaudeExeName(`D:\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe`) {
		t.Fatal("valid non-system-drive Store Claude path was rejected")
	}
	if validClaudeExePath(`C:\WindowsApps\Claude_20.3155.1.0_x64__pzs8sxrjxfjjc\app\claude.exe`) {
		t.Fatal("drive-root fake WindowsApps path was accepted as a trusted path")
	}
	if validClaudeExePath(`C:\Windows\System32\claude.exe`) {
		t.Fatal("non-Store Claude path was accepted")
	}
	if validClaudeExePath(`C:\Program Files\WindowsApps\Claude_test\app\other.exe`) {
		t.Fatal("non-Claude executable was accepted")
	}
}

func TestReparsePointIsRefused(t *testing.T) {
	t.Setenv("VENCLAVE_TEST_NO_ACL", "1")
	root := t.TempDir()
	target := filepath.Join(root, "target")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := exec.Command("cmd", "/c", "mklink", "/J", link, target).Run(); err != nil {
		t.Skipf("junction creation unavailable: %v", err)
	}
	if err := grantTree(root); err == nil {
		t.Fatal("grantTree followed a nested reparse point")
	}
}

func TestSwapRuntimeRecovery(t *testing.T) {
	t.Setenv("APPDATA", t.TempDir())
	if err := os.MkdirAll(filepath.Join(venclaveDir(), "hook"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(venclaveDir(), "hook", "old.dll"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	stage := filepath.Join(venclaveDir(), ".runtime-stage")
	for _, name := range []string{"hook", "tools"} {
		if err := os.MkdirAll(filepath.Join(stage, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(stage, "hook", "new.dll"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stage, "tools", "plugin-host.js"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stage, "door.js"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := swapRuntime(stage); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(venclaveDir(), "hook", "new.dll")); err != nil {
		t.Fatal("new runtime was not installed")
	}
	if _, err := os.Stat(filepath.Join(venclaveDir(), "hook", "old.dll")); !os.IsNotExist(err) {
		t.Fatal("old runtime file survived")
	}
	old := filepath.Join(venclaveDir(), ".runtime-old")
	if err := os.MkdirAll(filepath.Join(old, "hook"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(old, "hook", "old.dll"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := recoverRuntime(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(venclaveDir(), "hook", "old.dll")); err != nil {
		t.Fatal("runtime recovery did not restore the old item")
	}
}
