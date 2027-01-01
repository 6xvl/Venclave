package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

const errCancelled = syscall.Errno(1223) // ERROR_CANCELLED: No in Windows' administrator question

// errNotStarted: the person or a rule on the PC refused, so nothing of Claude was changed.
var errNotStarted = errors.New("the administrator part did not start")

// runAsAdmin starts exe with administrator rights and waits. It asks Windows itself: PowerShell would only give
// a refusal back as a translated sentence.
func runAsAdmin(exe, args string) (pid, code uint32, err error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	ole := syscall.NewLazyDLL("ole32.dll")
	if hr, _, _ := ole.NewProc("CoInitializeEx").Call(0, 0x6); int32(hr) >= 0 {
		defer ole.NewProc("CoUninitialize").Call()
	}
	info := struct { // SHELLEXECUTEINFOW
		size, mask              uint32
		hwnd                    uintptr
		verb, file, params, dir *uint16
		show                    int32
		app, idList             uintptr
		class                   *uint16
		classKey                uintptr
		hotKey                  uint32
		icon                    uintptr
		process                 syscall.Handle
	}{mask: 0x40 | 0x400, verb: utf16("runas"), file: utf16(exe), params: utf16(args)} // keep the process, no error boxes
	info.size = uint32(unsafe.Sizeof(info))
	if ok, _, e := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteExW").Call(uintptr(unsafe.Pointer(&info))); ok == 0 {
		return 0, 0, fmt.Errorf("%w: %w", errNotStarted, e)
	}
	defer syscall.CloseHandle(info.process)
	id, _, _ := kern32.NewProc("GetProcessId").Call(uintptr(info.process))
	if _, err := syscall.WaitForSingleObject(info.process, syscall.INFINITE); err != nil {
		return uint32(id), 0, err
	}
	err = syscall.GetExitCodeProcess(info.process, &code)
	return uint32(id), code, err
}

const reasonMark = "reason: "

// adminReason reads from the administrators' log why the part with that process id failed.
func adminReason(pid uint32) string {
	b, err := os.ReadFile(adminLogFile())
	if err != nil {
		return ""
	}
	lines := strings.Split(string(b), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if _, reason, ok := strings.Cut(lines[i], fmt.Sprintf(" [%d] %s", pid, reasonMark)); ok {
			return strings.TrimSpace(reason)
		}
	}
	return ""
}

// wrongAccount is set when setup runs as someone else than who is signed in to Windows. That happens when a person
// without administrator rights picks "Run as administrator" and types another account's password.
func wrongAccount() error {
	return accountProblem(sessionUser(), processUser())
}

func accountProblem(signedIn, setup *syscall.SID) error {
	if signedIn == nil || setup == nil {
		return nil // unknown is no reason to refuse
	}
	a, errA := signedIn.String()
	b, errB := setup.String()
	if errA != nil || errB != nil || a == b {
		return nil
	}
	return errWrongAccount
}

func sessionUser() *syscall.SID {
	const userName, domainName = 5, 7
	name, domain := sessionInfo(userName), sessionInfo(domainName)
	if name == "" {
		return nil
	}
	sid, _, _, err := syscall.LookupSID("", domain+`\`+name)
	if err != nil {
		return nil
	}
	return sid
}

func sessionInfo(what uintptr) string {
	const currentSession = 0xFFFFFFFF
	var text *uint16
	var size uint32
	wts := syscall.NewLazyDLL("wtsapi32.dll")
	if ok, _, _ := wts.NewProc("WTSQuerySessionInformationW").Call(0, currentSession, what, uintptr(unsafe.Pointer(&text)), uintptr(unsafe.Pointer(&size))); ok == 0 || text == nil {
		return ""
	}
	defer wts.NewProc("WTSFreeMemory").Call(uintptr(unsafe.Pointer(text)))
	return syscall.UTF16ToString(unsafe.Slice(text, size/2))
}

func processUser() *syscall.SID {
	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return nil
	}
	defer token.Close()
	user, err := token.GetTokenUser()
	if err != nil {
		return nil
	}
	sid, err := user.User.Sid.Copy()
	if err != nil {
		return nil
	}
	return sid
}

// toolError is a Windows tool that failed on a file; out is in the language of Windows.
type toolError struct {
	tool, path, out string
	err             error
}

func (e *toolError) Error() string {
	return strings.TrimSpace(fmt.Sprintf("%s %s: %v %s", e.tool, e.path, e.err, e.out))
}
func (e *toolError) Unwrap() error { return e.err }

// said is an error in words meant for the window. Any other error is for the log.
type said string

func (s said) Error() string { return string(s) }

const (
	errClaudeDamaged = said("Claude's files are damaged. Reinstall Claude, then try again.")
	errWrongAccount  = said("Close this and open setup again with a double-click.")
)

// plain is what the window shows: no file names, paths or codes. "Show log" has those.
func plain(err error) string {
	var words said
	if errors.As(err, &words) {
		return string(words)
	}
	var code syscall.Errno
	var tool *toolError
	switch errors.As(err, &code); {
	case code == errCancelled:
		return "Choose Yes when Windows asks for permission."
	case code == 32, code == 33: // sharing and lock violation
		return "Claude is still in use. Quit it and try again."
	case code == 39, code == 112: // disk full
		return "The disk is full. Make some room and try again."
	case code == 225, code == 226: // virus infected or deleted
		return "Your antivirus blocked Venclave CC. Allow it there and try again."
	case code == syscall.ERROR_ACCESS_DENIED, errors.As(err, &tool):
		return "Windows blocked the change. Check your antivirus."
	}
	return "Something went wrong. The log says why."
}

// logFailure writes the whole error, and who may do what with the file when Windows refused.
func logFailure(what string, err error) {
	logEnd(what, err)
	var link *os.LinkError
	var p *os.PathError
	var tool *toolError
	path := ""
	switch {
	case errors.As(err, &tool):
		path = tool.path
	case !errors.Is(err, os.ErrPermission):
		return
	case errors.As(err, &link):
		path = link.New
	case errors.As(err, &p):
		path = p.Path
	}
	for _, at := range []string{path, filepath.Dir(path)} {
		if path != "" {
			logStep("permissions of %s: %s", at, runHidden("icacls", at))
		}
	}
}
