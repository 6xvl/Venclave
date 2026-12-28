package main

import (
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

//go:embed asar_index.js
var asarIndexJS []byte

type asarPaths struct {
	res, exe, asar, backup, extracted, unpacked, legacyUnpacked string
}

func asarRepairErrorFile() string {
	return filepath.Join(venclaveDir(), "asar-error.txt")
}
func asarRepairLogFile() string {
	return filepath.Join(venclaveDir(), "asar-repair.log")
}

func recordRepairLog(message string) {
	_ = os.MkdirAll(venclaveDir(), 0o755)
	f, err := os.OpenFile(asarRepairLogFile(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintf(f, "%s %s\n", time.Now().UTC().Format(time.RFC3339), message)
}

func recordRepairError(err error) {
	if err == nil {
		_ = os.Remove(asarRepairErrorFile())
		return
	}
	_ = atomicWriteFile(asarRepairErrorFile(), []byte(err.Error()), 0o644)
}

func claudeMainRunning() error {
	target := claudePathOverride
	if target == "" {
		target, _ = findClaude()
	}
	os.Setenv("VENCLAVE_TARGET_CLAUDE", target)
	os.Setenv("VENCLAVE_TARGET_SID", targetUserSID())
	out := runHidden("powershell", "-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'
try {
  $target = $env:VENCLAVE_TARGET_CLAUDE
  $sid = $env:VENCLAVE_TARGET_SID
  $found = 'NOT_RUNNING'
  Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object {
    if ($_.CommandLine -like '*WindowsApps*') {
      $mine = $false
      if ($target) {
        if ($_.ExecutablePath -ieq $target) { $mine = $true }
      } else {
        $owner = Invoke-CimMethod -InputObject $_ -MethodName GetOwnerSid
        if ($owner.Sid -eq $sid) { $mine = $true }
      }
      if ($mine) {
        $found = 'RUNNING'
        $start = ''
        try { $start = $_.CreationDate.ToString('s') } catch {}
        Write-Output ("PROC|" + $_.ProcessId + "|" + $start + "|" + $_.ExecutablePath)
      }
    }
  }
  $found
} catch { 'ERROR:' + $_.Exception.Message }`)
	running, procs, verdict, clear := readClaudeCheck(out)
	for _, proc := range procs {
		logStep("Claude is open: %s", proc)
	}
	switch {
	case !running:
		logStep("no Claude window is open")
		return nil
	case clear:
		// An explicit RUNNING with the processes already logged above.
	default:
		// Could not tell (a PowerShell error, or unexpected output). Treated as open so we never
		// change Claude while it runs, but logged so the reason is visible.
		logStep("could not check whether Claude is open, treating it as open: %q", verdict)
	}
	if !clear {
		return errClaudeUnchecked
	}
	return errClaudeOpen
}

// readClaudeCheck reads the detection script's output. It returns whether Claude is open, the
// blocking processes it named, the final verdict word, and whether that verdict was a clear
// RUNNING/NOT_RUNNING (false means the output was unexpected, which counts as open to be safe).
func readClaudeCheck(out string) (running bool, procs []string, verdict string, clear bool) {
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "PROC|") {
			procs = append(procs, strings.TrimPrefix(line, "PROC|"))
			continue
		}
		verdict = line
	}
	switch verdict {
	case "NOT_RUNNING":
		return false, procs, verdict, true
	case "RUNNING":
		return true, procs, verdict, true
	default:
		return true, procs, verdict, false
	}
}

func programDataVenclaveDir() string {
	base := os.Getenv("ProgramData")
	if base == "" {
		base = `C:\ProgramData`
	}
	return filepath.Join(base, "Venclave")
}

func repairHelperPath() string {
	return filepath.Join(programDataVenclaveDir(), "VenclaveInstaller.exe")
}

func repairScriptPath() string {
	return filepath.Join(programDataVenclaveDir(), "run-repair.ps1")
}

func repairHashPath() string {
	return filepath.Join(programDataVenclaveDir(), "helper.sha256")
}

func removeHelperTarget(path string) error {
	fi, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if fi.IsDir() || fi.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("refusing to remove non-file repair helper path: %s", path)
	}
	return os.Remove(path)
}

func removeRepairHelper() error {
	dir := programDataVenclaveDir()
	if _, err := os.Lstat(dir); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	} else if isReparsePoint(dir) {
		return errors.New("repair helper directory is a link")
	}
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == filepath.Base(repairHelperPath()) || name == filepath.Base(repairHashPath()) || name == filepath.Base(repairScriptPath()) || name == "asar-error.txt" || name == "asar-repair.log" || strings.HasPrefix(name, ".") {
			if err := removeHelperTarget(filepath.Join(dir, name)); err != nil {
				return err
			}
		}
	}
	return os.Remove(dir)
}

func unregisterRepairTask() error {
	out := runHidden("powershell", "-NoProfile", "-Command", `Unregister-ScheduledTask -TaskName VenclaveRepair -Confirm:$false -ErrorAction SilentlyContinue; 'ok'`)
	if out != "ok" {
		return fmt.Errorf("could not remove VenclaveRepair task: %s", out)
	}
	return nil
}

func cleanupLegacyRepair() error {
	logStep("remove the old repair task")
	if err := unregisterRepairTask(); err != nil {
		return err
	}
	return removeRepairHelper()
}

func repairFromInstaller() error {
	err := runElevatedAsar("--asar-repair")
	recordRepairError(err)
	message := "repair: ok"
	if err != nil {
		message = "repair: " + err.Error()
	}
	recordRepairLog(message)
	return err
}

func repairAsar() error {
	if asarApplied() {
		return nil
	}
	if claudeMainRunning() != nil {
		logStep("repair: closing Claude so it can go ahead")
		if err := stopClaudeForAsar(); err != nil {
			return err
		}
		if err := claudeMainRunning(); err != nil {
			return err
		}
	}
	return applyAsar()
}

func currentAsarPaths() (asarPaths, error) {
	claude, _, err := findClaudeDetailed()
	if err != nil {
		return asarPaths{}, err
	}
	app := filepath.Dir(claude)
	res := filepath.Join(app, "resources")
	return asarPaths{
		res:            res,
		exe:            claude,
		asar:           filepath.Join(res, "app.asar"),
		backup:         filepath.Join(res, "_app.asar"),
		extracted:      filepath.Join(res, "_app"),
		unpacked:       filepath.Join(res, "app.asar.unpacked"),
		legacyUnpacked: filepath.Join(res, "_app.asar.unpacked"),
	}, nil
}

func asarApplied() bool {
	p, err := currentAsarPaths()
	if err != nil {
		return false
	}
	return asarAppliedAt(p)
}

func asarAppliedAt(p asarPaths) bool {
	if !validStubAsar(p.asar) || !validOriginalAsar(p.backup) || validateAsarPayload(p.backup) != nil || validateExtractedAsar(p.backup, p.extracted) != nil {
		return false
	}
	stubHash, err := asarHeaderHash(p.asar)
	return err == nil && exeContainsHash(p.exe, stubHash)
}

func asarBackupExists() bool {
	p, err := currentAsarPaths()
	if err != nil {
		return false
	}
	_, err = os.Stat(p.backup)
	return err == nil
}

func runTool(name, path string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	logStep("run %s %s", name, strings.Join(args, " "))
	out, err := cmd.CombinedOutput()
	logEnd(name, err)
	if err != nil {
		return &toolError{tool: name, path: path, out: strings.TrimSpace(string(out)), err: err}
	}
	return nil
}

func isReparsePoint(path string) bool {
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return true
	}
	attrs, err := syscall.GetFileAttributes(p)
	if err != nil {
		return false
	}
	return attrs&0x400 != 0
}

func checkNoReparse(root string) error {
	if _, err := os.Lstat(root); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if isReparsePoint(path) {
			return fmt.Errorf("refusing reparse point: %s", path)
		}
		return nil
	})
}

func grantFile(path string) error {
	if isReparsePoint(path) {
		return fmt.Errorf("refusing reparse point: %s", path)
	}
	if os.Getenv("VENCLAVE_TEST_NO_ACL") == "1" {
		return nil
	}
	if _, err := os.Stat(path); err != nil {
		return err
	}
	if err := runTool("takeown", path, "/F", path, "/A"); err != nil {
		return err
	}
	return runTool("icacls", path, path, "/grant", "*S-1-5-32-544:(F)")
}

func grantTree(path string) error {
	if err := checkNoReparse(path); err != nil {
		return err
	}
	if os.Getenv("VENCLAVE_TEST_NO_ACL") == "1" {
		return nil
	}
	if _, err := os.Stat(path); err != nil {
		return err
	}
	if err := runTool("takeown", path, "/F", path, "/R", "/A"); err != nil {
		return err
	}
	return runTool("icacls", path, path, "/grant", "*S-1-5-32-544:(OI)(CI)(F)", "/T", "/C")
}

func removeAsarTree(path string) error {
	if _, err := os.Stat(path); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if err := grantTree(path); err != nil {
		return err
	}
	return os.RemoveAll(path)
}

func applyAsar() error {
	p, err := currentAsarPaths()
	if err != nil {
		return err
	}
	return applyAsarAt(p)
}

func asarPermissionTargets(p asarPaths) []string {
	return []string{p.res, filepath.Dir(p.exe), p.asar, p.exe}
}

func applyAsarAt(p asarPaths) error {
	for _, target := range asarPermissionTargets(p) {
		if err := grantFile(target); err != nil {
			return err
		}
	}
	logStep("check app.asar")
	appOriginal := validOriginalAsar(p.asar) && validateAsarPayload(p.asar) == nil
	if appOriginal {
		logStep("back up app.asar")
		_ = grantFile(p.backup)
		if err := atomicCopyFile(p.asar, p.backup, 0o644); err != nil {
			return fmt.Errorf("back up original app.asar: %w", err)
		}
		same, err := filesEqual(p.asar, p.backup)
		if err != nil || !same {
			return errors.New("backup of original app.asar could not be verified")
		}
	} else if !validOriginalAsar(p.backup) {
		return fmt.Errorf("app.asar is neither a valid original nor a stub with a valid _app.asar backup: %w", errClaudeDamaged)
	}
	if !validOriginalAsar(p.backup) || validateAsarPayload(p.backup) != nil {
		return fmt.Errorf("_app.asar backup is invalid: %w", errClaudeDamaged)
	}
	origHash, err := asarHeaderHash(p.backup)
	if err != nil {
		return err
	}
	stub, err := buildStubAsar(p.backup, asarIndexJS)
	if err != nil {
		return err
	}
	stubHash, err := asarHeaderHashBytes(stub)
	if err != nil {
		return err
	}
	if appOriginal {
		logStep("prepare Claude.exe")
		if err := setExeHash(p.exe, origHash, stubHash); err != nil {
			return fmt.Errorf("prepare Claude.exe: %w", err)
		}
	}
	logStep("remove leftovers")
	_ = removeAsarTree(p.legacyUnpacked)
	temp := p.extracted + ".tmp-" + fmt.Sprintf("%d", os.Getpid())
	_ = removeAsarTree(temp)
	if err := os.MkdirAll(temp, 0o755); err != nil {
		return err
	}
	if err := grantTree(temp); err != nil {
		return err
	}
	logStep("unpack app.asar")
	if err := extractAsar(p.backup, p.unpacked, temp); err != nil {
		_ = removeAsarTree(temp)
		return err
	}
	if !extractedAppValid(temp) {
		_ = removeAsarTree(temp)
		return errors.New("extracted app is incomplete")
	}
	logStep("swap in the unpacked app")
	if err := replaceExtracted(p, temp); err != nil {
		_ = removeAsarTree(temp)
		return err
	}
	logStep("check the unpacked app")
	if err := validateExtractedAsar(p.backup, p.extracted); err != nil {
		return err
	}
	if err := setExeHash(p.exe, stubHash, origHash); err != nil {
		return err
	}
	logStep("write app.asar")
	wasStub := validStubAsar(p.asar)
	if err := atomicWriteFile(p.asar, stub, 0o644); err != nil {
		if !wasStub {
			_ = setExeHash(p.exe, origHash, stubHash)
		}
		return err
	}
	logStep("check the result")
	if !validStubAsar(p.asar) || !exeContainsHash(p.exe, stubHash) || !extractedAppValid(p.extracted) {
		return errors.New("app.asar installation could not be verified after write")
	}
	return nil
}

func replaceExtracted(p asarPaths, temp string) error {
	old := p.extracted + ".old-" + fmt.Sprintf("%d", os.Getpid())
	_ = removeAsarTree(old)
	if _, err := os.Stat(p.extracted); err == nil {
		if err := os.Rename(p.extracted, old); err != nil {
			return fmt.Errorf("move old extracted app: %w", err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.Rename(temp, p.extracted); err != nil {
		if _, statErr := os.Stat(old); statErr == nil {
			_ = os.Rename(old, p.extracted)
		}
		return fmt.Errorf("install extracted app: %w", err)
	}
	if err := grantTree(p.extracted); err != nil {
		return err
	}
	_ = removeAsarTree(old)
	return nil
}

func restoreAsar() error {
	p, err := currentAsarPaths()
	if err != nil {
		return err
	}
	return restoreAsarAt(p)
}

func restoreAsarAt(p asarPaths) error {
	for _, target := range asarPermissionTargets(p) {
		if err := grantFile(target); err != nil {
			return err
		}
	}
	if _, err := os.Stat(p.backup); errors.Is(err, os.ErrNotExist) {
		if !validOriginalAsar(p.asar) || validateAsarPayload(p.asar) != nil {
			return fmt.Errorf("_app.asar backup is missing and app.asar is not a valid original; leaving files untouched: %w", errClaudeDamaged)
		}
		appHash, err := asarHeaderHash(p.asar)
		if err != nil {
			return err
		}
		if err := setExeHash(p.exe, appHash); err != nil {
			return fmt.Errorf("restore Claude.exe: %w", err)
		}
		if err := removeAsarTree(p.extracted); err != nil {
			return err
		}
		return removeAsarTree(p.legacyUnpacked)
	} else if err != nil {
		return err
	}
	if !validOriginalAsar(p.backup) || validateAsarPayload(p.backup) != nil {
		return fmt.Errorf("_app.asar backup is invalid; leaving files untouched: %w", errClaudeDamaged)
	}
	backupHash, err := asarHeaderHash(p.backup)
	if err != nil {
		return err
	}
	stub, err := buildStubAsar(p.backup, asarIndexJS)
	if err != nil {
		return err
	}
	stubHash, err := asarHeaderHashBytes(stub)
	if err != nil {
		return err
	}
	if validOriginalAsar(p.asar) && validateAsarPayload(p.asar) == nil {
		appHash, err := asarHeaderHash(p.asar)
		if err != nil {
			return err
		}
		if err := setExeHash(p.exe, appHash, backupHash, stubHash); err != nil {
			return fmt.Errorf("restore Claude.exe: %w", err)
		}
		if err := removeAsarTree(p.extracted); err != nil {
			return err
		}
		if err := removeAsarTree(p.legacyUnpacked); err != nil {
			return err
		}
		return os.Remove(p.backup)
	}
	candidates := []string{stubHash}
	if curHash, err := asarHeaderHash(p.asar); err == nil {
		candidates = append(candidates, curHash)
	}
	if err := setExeHash(p.exe, backupHash, candidates...); err != nil {
		return fmt.Errorf("restore Claude.exe: %w", err)
	}
	if err := atomicCopyFile(p.backup, p.asar, 0o644); err != nil {
		return err
	}
	same, err := filesEqual(p.backup, p.asar)
	if err != nil || !same {
		return errors.New("restored app.asar does not match the original backup")
	}
	if err := removeAsarTree(p.extracted); err != nil {
		return err
	}
	if err := removeAsarTree(p.legacyUnpacked); err != nil {
		return err
	}
	if err := os.Remove(p.backup); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func needsClaudeTarget(flag string) bool {
	switch flag {
	case "--asar-apply", "--asar-restore", "--asar-repair":
		return true
	default:
		return false
	}
}

func quoteArg(s string) string {
	if s == "" {
		return `""`
	}
	if !strings.ContainsAny(s, " \t\"") {
		return s
	}
	return `"` + strings.ReplaceAll(s, `"`, `\"`) + `"`
}

const (
	errClaudeOpen      = said("Claude is open, maybe on another account. Quit it first.")
	errClaudeUnchecked = said("Couldn't check if Claude is closed. Try again.")
)

func runAsarFlag(flag string) error {
	// A window without administrator rights can't see the Claude of someone else who is signed in.
	if claudePathOverride != "" && (flag == "--asar-apply" || flag == "--asar-restore") {
		if err := claudeMainRunning(); err != nil {
			return err
		}
	}
	switch flag {
	case "--asar-apply":
		err := cleanupLegacyRepair()
		if err == nil {
			err = applyAsar()
		}
		return err
	case "--asar-restore":
		err := restoreAsar()
		if err == nil {
			err = cleanupLegacyRepair()
		}
		return err
	case "--asar-cleanup":
		return cleanupLegacyRepair()
	case "--asar-repair":
		err := cleanupLegacyRepair()
		if err == nil {
			err = repairAsar()
		}
		return err
	default:
		return fmt.Errorf("unknown administrator mode: %s", flag)
	}
}

func runElevatedAsar(flag string) error {
	if adminPart {
		return runAsarFlag(flag)
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	args := flag
	claude, _, err := findClaudeDetailed()
	if needsClaudeTarget(flag) && err != nil {
		return err
	}
	if claude != "" {
		args += " --claude " + quoteArg(claude)
	}
	logStep("ask for administrator rights and wait for %s", flag)
	pid, code, err := runAsAdmin(exe, args)
	if err != nil {
		return err
	}
	logStep("%s came back with %d, its steps are in %s", flag, code, adminLogFile())
	if code == 0 {
		return nil
	}
	if reason := adminReason(pid); reason != "" {
		return said(reason)
	}
	return fmt.Errorf("The administrator part stopped without a reason (code %d).", code)
}

func stopClaudeForAsar() error {
	if os.Getenv("VENCLAVE_NO_KILL") == "1" {
		return nil
	}
	target := claudePathOverride
	if target == "" {
		target, _ = findClaude()
	}
	os.Setenv("VENCLAVE_TARGET_CLAUDE", target)
	os.Setenv("VENCLAVE_TARGET_SID", targetUserSID())
	script := `$ErrorActionPreference = 'Stop'
$closed = 0
$failed = 0
$last = ''
$target = $env:VENCLAVE_TARGET_CLAUDE
$sid = $env:VENCLAVE_TARGET_SID
function Mine {
  param($p)
  if ($p.CommandLine -notlike '*WindowsApps*') { return $false }
  if ($target) { return ($p.ExecutablePath -ieq $target) }
  $owner = Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid
  return ($owner.Sid -eq $sid)
}
$deadline = (Get-Date).AddSeconds(15)
do {
  $left = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | Where-Object { Mine $_ })
  if ($left.Count -eq 0) { break }
  foreach ($p in $left) {
    try {
      Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
      $closed++
    } catch {
      $failed++
      $last = $_.Exception.Message
    }
  }
  Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $deadline)
$left = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | Where-Object { Mine $_ })
Write-Output ("CLOSED:" + $closed + " FAILED:" + $failed + " REMAINING:" + $left.Count + " " + $last)`
	logStep("closing the open Claude window")
	out := strings.TrimSpace(runHidden("powershell", "-NoProfile", "-Command", script))
	logStep("close Claude: %s", out)
	if !strings.Contains(out, "REMAINING:") {
		return errClaudeUnchecked
	}
	if !strings.Contains(out, "REMAINING:0") {
		return errClaudeOpen
	}
	return nil
}

// relaunchClaude starts the Store Claude again as the user after a successful install or repair,
// so the installer closes and reopens it the way Vencord does. It never blocks or fails the install.
func relaunchClaude() {
	logStep("reopening Claude")
	// shell:AppsFolder\<PackageFamilyName>!Claude launches the packaged app in the user's session.
	script := `$ErrorActionPreference = 'Stop'
try {
  $p = Get-AppxPackage -Name Claude | Select-Object -First 1
  if (-not $p) { Write-Output 'NOPKG'; return }
  Start-Process ("shell:AppsFolder\" + $p.PackageFamilyName + "!Claude")
  Write-Output 'LAUNCHED'
} catch { Write-Output ('ERR:' + $_.Exception.Message) }`
	out, err := runHiddenFor(15*time.Second, "powershell", "-NoProfile", "-Command", script)
	switch {
	case err != nil:
		logStep("could not reopen Claude (%v); open it yourself", err)
	case out == "LAUNCHED":
		logStep("Claude reopened")
	default:
		logStep("could not reopen Claude (%s); open it yourself", out)
	}
}
