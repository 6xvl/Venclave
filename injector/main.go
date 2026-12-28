package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const (
	processAllAccess = 0x1FFFFF
	memCommitReserve = 0x3000
	pageReadWrite    = 0x04
	memRelease       = 0x8000
)

var (
	kernel32            = syscall.NewLazyDLL("kernel32.dll")
	procOpenProcess     = kernel32.NewProc("OpenProcess")
	procVirtualAllocEx  = kernel32.NewProc("VirtualAllocEx")
	procVirtualFreeEx   = kernel32.NewProc("VirtualFreeEx")
	procWriteProcessMem = kernel32.NewProc("WriteProcessMemory")
	procCreateRemoteThr = kernel32.NewProc("CreateRemoteThread")
	procWaitForObject   = kernel32.NewProc("WaitForSingleObject")
	procCloseHandle     = kernel32.NewProc("CloseHandle")
	procLoadLibraryW    = kernel32.NewProc("LoadLibraryW")
)

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "FAIL: "+format+"\n", args...)
	os.Exit(1)
}

func waitFile(path string, timeout time.Duration) (string, error) {
	deadline := time.Now().Add(timeout)
	for {
		b, err := os.ReadFile(path)
		if err == nil {
			return string(b), nil
		}
		if time.Now().After(deadline) {
			return "", fmt.Errorf("timed out waiting for %s", path)
		}
		time.Sleep(25 * time.Millisecond)
	}
}

func sendCommand(hookDir, command string, timeout time.Duration) (string, error) {
	ioDir := filepath.Join(hookDir, "io")
	if err := os.MkdirAll(ioDir, 0o755); err != nil {
		return "", err
	}
	res := filepath.Join(ioDir, "res.txt")
	cmd := filepath.Join(ioDir, "cmd.txt")
	os.Remove(res)
	os.Remove(filepath.Join(ioDir, "cmd.run"))
	os.Remove(cmd)
	tmp := filepath.Join(ioDir, fmt.Sprintf("cmd_%d.tmp", time.Now().UnixNano()))
	if err := os.WriteFile(tmp, []byte(command+"\n"), 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, cmd); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return waitFile(res, timeout)
}

func inject(hookDir string, pid uint32) error {
	hook, err := filepath.Abs(hookDir)
	if err != nil {
		return err
	}
	ioDir := filepath.Join(hook, "io")
	loadedDir := filepath.Join(hook, "dist", "loaded")
	if err := os.MkdirAll(ioDir, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(loadedDir, 0o755); err != nil {
		return err
	}
	src := filepath.Join(hook, "dist", "door_native64.dll")
	data, err := os.ReadFile(src)
	if err != nil {
		return fmt.Errorf("missing door DLL: %w", err)
	}
	copyPath := filepath.Join(loadedDir, fmt.Sprintf("door_native2_%d.dll", time.Now().UnixMilli()))
	if err := os.WriteFile(copyPath, data, 0o644); err != nil {
		return err
	}

	pidPath := filepath.Join(ioDir, "pid.txt")
	pidText := strconv.FormatUint(uint64(pid), 10)
	oldPid := ""
	if b, err := os.ReadFile(pidPath); err == nil {
		oldPid = strings.TrimSpace(string(b))
	}
	if b, err := os.ReadFile(filepath.Join(ioDir, "door.txt")); err == nil {
		fields := strings.Fields(string(b))
		if len(fields) >= 2 && fields[0] == "v2" {
			oldPid = fields[1]
		}
	}
	if oldPid == pidText {
		if _, err := sendCommand(hook, "unload", 2*time.Second); err == nil {
			time.Sleep(100 * time.Millisecond)
		}
	}
	os.Remove(filepath.Join(ioDir, "res.txt"))
	os.Remove(filepath.Join(ioDir, "cmd.txt"))
	os.Remove(filepath.Join(ioDir, "cmd.run"))
	os.Remove(filepath.Join(ioDir, "door.txt"))

	h, _, callErr := procOpenProcess.Call(processAllAccess, 0, uintptr(pid))
	if h == 0 {
		return fmt.Errorf("OpenProcess(%d): %v", pid, callErr)
	}
	defer procCloseHandle.Call(h)

	path16, err := syscall.UTF16FromString(copyPath)
	if err != nil {
		return err
	}
	size := uintptr(len(path16) * 2)
	mem, _, callErr := procVirtualAllocEx.Call(h, 0, size, memCommitReserve, pageReadWrite)
	if mem == 0 {
		return fmt.Errorf("VirtualAllocEx: %v", callErr)
	}
	defer procVirtualFreeEx.Call(h, mem, 0, memRelease)

	written := uintptr(0)
	ok, _, callErr := procWriteProcessMem.Call(h, mem, uintptr(unsafe.Pointer(&path16[0])), size, uintptr(unsafe.Pointer(&written)))
	if ok == 0 {
		return fmt.Errorf("WriteProcessMemory: %v", callErr)
	}
	start := procLoadLibraryW.Addr()
	thread, _, callErr := procCreateRemoteThr.Call(h, 0, 0, start, mem, 0, 0)
	if thread == 0 {
		return fmt.Errorf("CreateRemoteThread: %v", callErr)
	}
	procWaitForObject.Call(thread, 10000)
	procCloseHandle.Call(thread)

	res, err := waitFile(filepath.Join(ioDir, "res.txt"), 25*time.Second)
	if err != nil {
		return fmt.Errorf("door did not report in 25 s: %w", err)
	}
	text := strings.TrimSpace(res)
	if !strings.HasPrefix(text, "OK") {
		return fmt.Errorf("%s", text)
	}
	os.WriteFile(pidPath, []byte(strconv.FormatUint(uint64(pid), 10)), 0o644)
	fmt.Println(text)
	return nil
}

func load(hookDir, dllPath string) error {
	hook, err := filepath.Abs(hookDir)
	if err != nil {
		return err
	}
	dll, err := filepath.Abs(dllPath)
	if err != nil {
		return err
	}
	if _, err := os.Stat(dll); err != nil {
		return fmt.Errorf("missing DLL: %w", err)
	}
	out, err := sendCommand(hook, "load "+dll, 30*time.Second)
	if err != nil {
		return err
	}
	text := strings.TrimSpace(out)
	fmt.Println(text)
	if strings.HasPrefix(text, "FAIL") {
		return fmt.Errorf("%s", text)
	}
	return nil
}

func main() {
	if len(os.Args) < 3 {
		fail("usage: VenclaveDoor.exe inject <hookDir> <pid> | load <hookDir> <dll> | ping <hookDir> | unload <hookDir>")
	}
	cmd := os.Args[1]
	hook := os.Args[2]
	switch cmd {
	case "inject":
		if len(os.Args) < 4 {
			fail("missing pid")
		}
		n, err := strconv.ParseUint(os.Args[3], 10, 32)
		if err != nil {
			fail("bad pid: %v", err)
		}
		if err := inject(hook, uint32(n)); err != nil {
			fail("%v", err)
		}
	case "load":
		if len(os.Args) < 4 {
			fail("missing dll")
		}
		if err := load(hook, os.Args[3]); err != nil {
			fail("%v", err)
		}
	case "ping", "unload":
		out, err := sendCommand(hook, cmd, 15*time.Second)
		if err != nil {
			fail("%v", err)
		}
		fmt.Println(strings.TrimSpace(out))
	default:
		fail("unknown command %s", cmd)
	}
}
