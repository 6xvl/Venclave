package main

import (
	"io/fs"
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

var (
	soundOnce  sync.Once
	soundQueue chan string
	soundPins  runtime.Pinner
)

func play(name string) {
	path := "dist/sounds/" + name + ".wav"
	if _, err := fs.Stat(distFS, path); err != nil {
		return
	}
	soundOnce.Do(func() {
		soundQueue = make(chan string, 16)
		go func() {
			const loadLibrarySearchSystem32 = 0x800
			dll, _, _ := kern32.NewProc("LoadLibraryExW").Call(uintptr(unsafe.Pointer(utf16("winmm.dll"))), 0, loadLibrarySearchSystem32)
			if dll == 0 {
				return
			}
			proc, err := syscall.GetProcAddress(syscall.Handle(dll), "PlaySoundW")
			if err != nil {
				return
			}
			const sndAsync, sndNoDefault, sndMemory = 0x1, 0x2, 0x4
			waves := make(map[string][]byte)
			for path := range soundQueue {
				data := waves[path]
				if data == nil {
					data, _ = distFS.ReadFile(path)
					if len(data) == 0 {
						continue
					}
					// WinMM keeps this pointer after returning. The worker pins each clip until exit.
					soundPins.Pin(&data[0])
					waves[path] = data
				}
				syscall.SyscallN(proc, uintptr(unsafe.Pointer(&data[0])), 0, sndMemory|sndAsync|sndNoDefault)
			}
		}()
	})
	select {
	case soundQueue <- path:
	default:
	}
}
