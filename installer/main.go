package main

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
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

//go:embed all:dist
var distFS embed.FS

type statusInfo struct {
	ClaudeFound bool
	ClaudePath  string
	ClaudeName  string
	NodePath    string
	Installed   bool
	AppDir      string
	PluginsDir  string
	Mode        string
	Error       string
}

var status statusInfo

var claudePathOverride string

func appDataDir() string {
	if v := os.Getenv("APPDATA"); v != "" {
		return v
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "AppData", "Roaming")
}

func venclaveDir() string { return filepath.Join(appDataDir(), "Venclave") }
func appDir() string      { return venclaveDir() }
func pluginsDir() string  { return filepath.Join(venclaveDir(), "plugins") }
func configFile() string  { return filepath.Join(venclaveDir(), "config.json") }
func startupDir() string {
	return filepath.Join(appDataDir(), "Microsoft", "Windows", "Start Menu", "Programs", "Startup")
}
func runtimePath() string { return filepath.Join(venclaveDir(), "tools", "plugin-host.js") }

func runHiddenErr(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	return strings.TrimSpace(string(out)), err
}

func runHidden(name string, args ...string) string {
	out, _ := runHiddenErr(name, args...)
	return out
}

// runHiddenFor runs a hidden command but gives up after d, so a stuck PowerShell never freezes the window.
func runHiddenFor(d time.Duration, name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.Output()
	if ctx.Err() == context.DeadlineExceeded {
		return "", ctx.Err()
	}
	return strings.TrimSpace(string(out)), err
}

var errClaudeNotFound = errors.New("Claude Desktop (Microsoft Store) was not found.")

func claudeFromLocation(loc string) (string, string, error) {
	if loc == "" || loc == "__NONE__" {
		return "", "", errClaudeNotFound
	}
	exe := filepath.Join(loc, "app", "claude.exe")
	if _, err := os.Stat(exe); err != nil {
		return "", "", fmt.Errorf("Claude package is incomplete at %s: %w", loc, err)
	}
	version := strings.TrimPrefix(filepath.Base(loc), "Claude_")
	return exe, version, nil
}

func validClaudeExeName(path string) bool {
	clean := filepath.Clean(path)
	if !strings.EqualFold(filepath.Base(clean), "claude.exe") || !strings.EqualFold(filepath.Base(filepath.Dir(clean)), "app") {
		return false
	}
	packageDir := filepath.Dir(filepath.Dir(clean))
	packageName := strings.ToLower(filepath.Base(packageDir))
	if !strings.HasPrefix(packageName, "claude_") || !strings.HasSuffix(packageName, "_pzs8sxrjxfjjc") {
		return false
	}
	return strings.EqualFold(filepath.Base(filepath.Dir(packageDir)), "WindowsApps")
}

func validClaudeExePath(path string) bool {
	if !validClaudeExeName(path) {
		return false
	}
	clean := filepath.Clean(path)
	windowsApps := filepath.Dir(filepath.Dir(filepath.Dir(clean)))
	return strings.EqualFold(filepath.Base(filepath.Dir(windowsApps)), "Program Files")
}

func claudePathMatchesLocations(path string, locations []string) bool {
	target := strings.ToLower(filepath.Clean(path))
	for _, location := range locations {
		if strings.TrimSpace(location) == "" {
			continue
		}
		candidate := strings.ToLower(filepath.Clean(filepath.Join(strings.TrimSpace(location), "app", "claude.exe")))
		if candidate == target {
			return true
		}
	}
	return false
}

func registeredClaudePath(path string) bool {
	out, err := runHiddenErr("powershell", "-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'
try {
  $locations = @()
  $ok = $false
  try { $locations += @(Get-AppxPackage -Name Claude -ErrorAction Stop | ForEach-Object { $_.InstallLocation }); $ok = $true } catch {}
  try { $locations += @(Get-AppxPackage -AllUsers -Name Claude -ErrorAction Stop | ForEach-Object { $_.InstallLocation }); $ok = $true } catch {}
  if (-not $ok) { '__ERROR__' } elseif ($locations.Count -eq 0) { '__NONE__' } else { [string]::Join([Environment]::NewLine, $locations) }
} catch { '__ERROR__' }`)
	if err != nil {
		return false
	}
	if out == "__ERROR__" || out == "__NONE__" {
		return false
	}
	var locations []string
	for _, line := range strings.Split(out, "\n") {
		if strings.TrimSpace(line) != "" {
			locations = append(locations, strings.TrimSpace(line))
		}
	}
	return claudePathMatchesLocations(path, locations)
}

func findClaudeDetailed() (string, string, error) {
	if claudePathOverride != "" {
		if !validClaudeExeName(claudePathOverride) || !registeredClaudePath(claudePathOverride) {
			return "", "", fmt.Errorf("refusing unregistered Claude package path: %s", claudePathOverride)
		}
		if _, err := os.Stat(claudePathOverride); err != nil {
			return "", "", err
		}
		loc := filepath.Dir(filepath.Dir(claudePathOverride))
		return claudePathOverride, strings.TrimPrefix(filepath.Base(loc), "Claude_"), nil
	}
	loc, err := runHiddenErr("powershell", "-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'
try {
  $p = @(Get-AppxPackage -Name Claude | Sort-Object Version -Descending | Select-Object -First 1)
  if ($p.Count -eq 0) { '__NONE__' } else { $p[0].InstallLocation }
} catch { Write-Error $_; exit 1 }`)
	if err != nil {
		return "", "", err
	}
	return claudeFromLocation(loc)
}

func targetUserSID() string {
	return currentUserSID()
}

func findClaude() (string, string) {
	exe, version, _ := findClaudeDetailed()
	return exe, version
}

func currentUserSID() string {
	return runHidden("powershell", "-NoProfile", "-Command", `[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value`)
}

func findNode() string {
	if p := os.Getenv("VENCLAVE_NODE"); p != "" {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	if p, err := exec.LookPath("node"); err == nil {
		return p
	}
	for _, p := range []string{
		`C:\Program Files\nodejs\node.exe`,
		`C:\Program Files (x86)\nodejs\node.exe`,
	} {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

func refreshStatus() {
	claude, version := findClaude()
	status = statusInfo{
		ClaudeFound: claude != "",
		ClaudePath:  claude,
		ClaudeName:  version,
		NodePath:    findNode(),
		AppDir:      appDir(),
		PluginsDir:  pluginsDir(),
		Mode:        "asar",
	}
	if _, err := os.Stat(runtimePath()); err == nil {
		status.Installed = asarApplied()
		if !status.Installed {
			if msg, err := os.ReadFile(asarRepairErrorFile()); err == nil && strings.TrimSpace(string(msg)) != "" {
				status.Error = strings.TrimSpace(string(msg))
			} else {
				status.Error = "Venclave needs repair"
			}
		}
	}
}

func removeRuntime() {
	for _, name := range []string{"loader", "tools", "hook", "door.js", "app", "VenclaveInstaller.exe", "asar-result.txt", "asar-error.txt", "asar-repair.log", "install.log", ".runtime-stage", ".runtime-old"} {
		_ = os.RemoveAll(filepath.Join(venclaveDir(), name))
	}
}

func runtimeItems() []string { return []string{"hook", "tools", "door.js"} }

func stageRuntime() (string, error) {
	stage := filepath.Join(venclaveDir(), ".runtime-stage")
	_ = os.RemoveAll(stage)
	if err := copyEmbeddedDir("dist/app", stage, nil); err != nil {
		_ = os.RemoveAll(stage)
		return "", err
	}
	for _, required := range []string{"door.js", filepath.Join("tools", "plugin-host.js"), "hook"} {
		if _, err := os.Stat(filepath.Join(stage, required)); err != nil {
			_ = os.RemoveAll(stage)
			return "", fmt.Errorf("runtime is incomplete: %s: %w", required, err)
		}
	}
	return stage, nil
}

func recoverRuntime() error {
	old := filepath.Join(venclaveDir(), ".runtime-old")
	if _, err := os.Stat(old); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	for _, name := range runtimeItems() {
		src := filepath.Join(old, name)
		if _, err := os.Stat(src); err != nil {
			continue
		}
		dst := filepath.Join(venclaveDir(), name)
		_ = os.RemoveAll(dst)
		if err := os.Rename(src, dst); err != nil {
			return err
		}
	}
	return os.RemoveAll(old)
}

func swapRuntime(stage string) error {
	if err := recoverRuntime(); err != nil {
		return err
	}
	backup := filepath.Join(venclaveDir(), ".runtime-old")
	if err := os.MkdirAll(backup, 0o755); err != nil {
		return err
	}
	var movedOld, movedNew []string
	rollback := func() {
		for _, name := range movedNew {
			_ = os.RemoveAll(filepath.Join(venclaveDir(), name))
		}
		for _, name := range movedOld {
			_ = os.Rename(filepath.Join(backup, name), filepath.Join(venclaveDir(), name))
		}
		_ = os.RemoveAll(backup)
	}
	for _, name := range runtimeItems() {
		dst := filepath.Join(venclaveDir(), name)
		if _, err := os.Stat(dst); err == nil {
			if err := os.Rename(dst, filepath.Join(backup, name)); err != nil {
				rollback()
				return err
			}
			movedOld = append(movedOld, name)
		} else if !errors.Is(err, os.ErrNotExist) {
			rollback()
			return err
		}
	}
	for _, name := range runtimeItems() {
		src := filepath.Join(stage, name)
		if _, err := os.Stat(src); err != nil {
			rollback()
			return fmt.Errorf("runtime is incomplete: %s: %w", name, err)
		}
		if err := os.Rename(src, filepath.Join(venclaveDir(), name)); err != nil {
			rollback()
			return err
		}
		movedNew = append(movedNew, name)
	}
	_ = os.RemoveAll(backup)
	_ = os.RemoveAll(stage)
	for _, name := range []string{"loader", "app", "VenclaveInstaller.exe"} {
		_ = os.RemoveAll(filepath.Join(venclaveDir(), name))
	}
	return nil
}

func copyEmbeddedDir(root, target string, skipExisting map[string]bool) error {
	return fs.WalkDir(distFS, root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		rel := strings.TrimPrefix(p, root)
		rel = strings.TrimPrefix(rel, "/")
		rel = filepath.FromSlash(rel)
		dest := filepath.Join(target, rel)
		if skipExisting != nil && skipExisting[filepath.Base(rel)] {
			if _, err := os.Stat(dest); err == nil {
				return nil
			}
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		data, err := distFS.ReadFile(p)
		if err != nil {
			return err
		}
		return writeFile(dest, data)
	})
}

func writeFile(dest string, data []byte) error {
	if old, err := os.ReadFile(dest); err == nil && bytes.Equal(old, data) {
		return nil
	}
	if err := atomicWriteFile(dest, data, 0o644); err == nil {
		return nil
	}
	return writeFileMoveAside(dest, data, 0o644)
}

// readConfig also returns what the user added, such as the path of a compiler.
func readConfig() (map[string]any, error) {
	cfg := map[string]any{}
	data, err := os.ReadFile(configFile())
	if errors.Is(err, fs.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(bytes.TrimPrefix(data, []byte("\xEF\xBB\xBF")), &cfg); err != nil || cfg == nil {
		return nil, fmt.Errorf("config.json has a mistake: %v", err)
	}
	return cfg, nil
}

func writeConfig(cfg map[string]any, node string) error {
	if err := os.MkdirAll(venclaveDir(), 0o755); err != nil {
		return err
	}
	cfg["nodePath"], cfg["appDir"], cfg["version"] = node, appDir(), "0.1.0"
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return atomicWriteFile(configFile(), append(data, '\n'), 0o644)
}

// Older versions kept a loader running from the Startup folder.
func removeOldStartup() {
	_ = os.Remove(filepath.Join(startupDir(), "Venclave.vbs"))
	old := filepath.Join(startupDir(), "ClaudeModLoader.vbs")
	if b, err := os.ReadFile(old); err == nil && strings.Contains(strings.ToLower(string(b)), "claudeapp") {
		_ = os.Remove(old)
	}
}

func stopLoaders() {
	if os.Getenv("VENCLAVE_NO_KILL") == "1" {
		return
	}
	// Old installs may still have the retired task/loader; clear them before installing or removing.
	ps := `Unregister-ScheduledTask -TaskName Venclave -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName VenclaveRepair -Confirm:$false -ErrorAction SilentlyContinue
function Loaders { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*loader.js*' -and ($_.CommandLine -like '*Venclave*' -or $_.CommandLine -like '*ClaudeApp*') } }
for ($i = 0; $i -lt 60 -and (Loaders) -and (Get-NetTCPConnection -LocalPort 9231 -State Listen -ErrorAction SilentlyContinue); $i++) { Start-Sleep 1 }
Loaders | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
	cmd := exec.Command("powershell", "-NoProfile", "-Command", ps)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	_ = cmd.Run()
}

func install() error {
	logStep("install: look for Node.js and Claude")
	node := findNode()
	if node == "" {
		return errors.New("Node.js not found. Install Node.js 22 or newer first.")
	}
	if claude, _ := findClaude(); claude == "" {
		return errors.New("Claude Desktop (Microsoft Store) was not found.")
	}
	cfg, err := readConfig()
	if err != nil {
		return err
	}
	logStep("stop old loaders")
	stopLoaders()
	logStep("unpack Venclave")
	stage, err := stageRuntime()
	if err != nil {
		return err
	}
	logStep("close Claude")
	if err := stopClaudeForAsar(); err != nil {
		return err
	}
	logStep("put Venclave in place")
	if err := swapRuntime(stage); err != nil {
		return err
	}
	if err := os.MkdirAll(venclaveDir(), 0o755); err != nil {
		return err
	}
	logStep("copy the plugins")
	if err := copyEmbeddedDir("dist/plugins", pluginsDir(), map[string]bool{
		"custom_system_prompt.txt": true,
		"settings.json":            true,
	}); err != nil {
		return err
	}
	logStep("write the settings")
	cfg["mode"] = "asar"
	if err := writeConfig(cfg, node); err != nil {
		return err
	}
	removeOldStartup()
	err = runElevatedAsar("--asar-apply")
	if err != nil {
		recordRepairError(err)
		recordRepairLog("install: " + err.Error())
	} else {
		recordRepairError(nil)
	}
	return err
}

func asarRestoreNeeded() (bool, error) {
	p, err := currentAsarPaths()
	if err != nil {
		return false, err
	}
	if _, err := os.Stat(p.backup); err == nil {
		return true, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	return validStubAsar(p.asar), nil
}

func repairHelperInstalled() bool {
	_, err := os.Stat(repairHelperPath())
	return err == nil
}

func uninstall() error {
	stopLoaders()
	if err := stopClaudeForAsar(); err != nil {
		return err
	}
	restore, err := asarRestoreNeeded()
	if err != nil && !errors.Is(err, errClaudeNotFound) {
		return fmt.Errorf("check Claude installation: %w", err)
	}
	if errors.Is(err, errClaudeNotFound) {
		restore = false
	}
	if restore {
		if err := runElevatedAsar("--asar-restore"); err != nil {
			return err
		}
	} else if repairHelperInstalled() {
		if err := runElevatedAsar("--asar-cleanup"); err != nil {
			return err
		}
	}
	removeOldStartup()
	removeRuntime()
	_ = os.Remove(configFile())
	_ = os.Remove(filepath.Join(venclaveDir(), "loaded.json"))
	return nil
}

func cliOption(args []string, name string) string {
	for i := 1; i+1 < len(args); i++ {
		if args[i] == name {
			return args[i+1]
		}
	}
	return ""
}

func runCLI(args []string) bool {
	if len(args) == 0 {
		return false
	}
	if strings.HasPrefix(args[0], "--asar-") {
		logStep("administrator part starts: %s", args[0])
		if v := cliOption(args, "--claude"); v != "" {
			claudePathOverride = v
		}
		if needsClaudeTarget(args[0]) && claudePathOverride == "" {
			fmt.Fprintln(os.Stderr, "FAIL: --claude is required for this mode")
			os.Exit(1)
		}
	}
	switch args[0] {
	case "--install":
		err := install()
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("OK: Venclave installed at", appDir())
		return true
	case "--repair":
		err := repairFromInstaller()
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		refreshStatus()
		data, _ := json.MarshalIndent(status, "", "  ")
		fmt.Println(string(data))
		if status.Error != "" {
			os.Exit(1)
		}
		return true
	case "--uninstall":
		err := uninstall()
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("OK: Venclave runtime removed; plugins kept in", pluginsDir())
		return true
	case "--status":
		refreshStatus()
		data, _ := json.MarshalIndent(status, "", "  ")
		fmt.Println(string(data))
		if status.Error != "" {
			os.Exit(1)
		}
		return true
	case "--asar-apply":
		err := cleanupLegacyRepair()
		if err == nil {
			err = applyAsar()
		}
		logEnd("--asar-apply", err)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("OK: app.asar mode applied")
		return true
	case "--asar-restore":
		err := restoreAsar()
		if err == nil {
			err = cleanupLegacyRepair()
		}
		logEnd("--asar-restore", err)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("OK: app.asar mode restored")
		return true
	case "--asar-cleanup":
		err := cleanupLegacyRepair()
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("OK: Venclave repair task removed")
		return true
	case "--asar-repair":
		err := cleanupLegacyRepair()
		if err == nil {
			err = repairAsar()
		}
		logEnd("--asar-repair", err)
		if err != nil {
			fmt.Fprintln(os.Stderr, "FAIL:", err)
			os.Exit(1)
		}
		return true
	}
	return false
}

func main() {
	if len(os.Args) > 1 {
		attachConsole()
		if runCLI(os.Args[1:]) {
			return
		}
		fmt.Fprintln(os.Stderr, "unknown option:", strings.Join(os.Args[1:], " "))
		os.Exit(1)
	}
	runWindow()
}
