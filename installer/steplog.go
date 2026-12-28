package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var adminPart = elevated()

func elevated() bool {
	token, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return true
	}
	defer token.Close()
	const tokenElevation = 20
	var on, size uint32
	err = syscall.GetTokenInformation(token, tokenElevation, (*byte)(unsafe.Pointer(&on)), uint32(unsafe.Sizeof(on)), &size)
	return err != nil || on != 0
}

// stepLogFile: any program can redirect the user's folder, so with administrator rights the log goes where only administrators can.
func stepLogFile() string {
	if adminPart {
		return adminLogFile()
	}
	return filepath.Join(venclaveDir(), "install.log")
}

func adminLogFile() string {
	return filepath.Join(os.Getenv("SystemRoot"), "Logs", "Venclave-install.log")
}

var oneLine = strings.NewReplacer("\r\n", " | ", "\n", " | ")

// logStep writes a line before each step, so the last one shows where the installer stopped.
func logStep(format string, args ...any) {
	if !adminPart {
		_ = os.MkdirAll(venclaveDir(), 0o755)
	}
	f, err := os.OpenFile(stepLogFile(), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = fmt.Fprintf(f, "%s [%d] %s\n", time.Now().Format("2006-01-02 15:04:05.000"), os.Getpid(), oneLine.Replace(fmt.Sprintf(format, args...)))
}

func logEnd(what string, err error) {
	if err != nil {
		logStep("%s: FAILED: %v", what, err)
		return
	}
	logStep("%s: ok", what)
}
