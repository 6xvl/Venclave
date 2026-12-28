package main

import (
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"
)

var setFileInfo = syscall.NewLazyDLL("kernel32.dll").NewProc("SetFileInformationByHandle")

func atomicWriteFile(path string, data []byte, perm os.FileMode) error {
	return stageFile(path, bytes.NewReader(data), perm, false)
}

func atomicCopyFile(src, dst string, perm os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	return stageFile(dst, in, perm, false)
}

// A new file may inherit read-only access. Ask for DELETE at creation
// and keep that handle through the rename or cleanup.
func stageFile(path string, src io.Reader, perm os.FileMode, allowMoveAside bool) (err error) {
	dst, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	dir := filepath.Dir(dst)
	if err = os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	tmp := filepath.Join(dir, ".venclave.tmp-"+rand.Text())
	name, err := syscall.UTF16PtrFromString(tmp)
	if err != nil {
		return err
	}
	const deleteAccess = 0x10000
	h, err := syscall.CreateFile(name, syscall.GENERIC_WRITE|deleteAccess, 0, nil, syscall.CREATE_NEW, syscall.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return &os.PathError{Op: "create", Path: tmp, Err: err}
	}
	f := os.NewFile(uintptr(h), tmp)
	defer func() {
		if err != nil {
			if perm&0200 == 0 {
				if reset := f.Chmod(0600); reset != nil {
					err = errors.Join(err, reset)
				}
			}
			const fileDispositionInfo = 4
			remove := uint32(1)
			if ok, _, e := setFileInfo.Call(f.Fd(), fileDispositionInfo, uintptr(unsafe.Pointer(&remove)), unsafe.Sizeof(remove)); ok == 0 {
				err = errors.Join(err, fmt.Errorf("clean up %s: %w", tmp, e))
			}
		}
		if closeErr := f.Close(); closeErr != nil {
			err = errors.Join(err, closeErr)
		}
	}()
	if _, err = io.Copy(f, src); err != nil {
		return err
	}
	if err = f.Sync(); err != nil {
		return err
	}
	if err = f.Chmod(perm); err != nil {
		return err
	}
	if info, e := os.Stat(dst); e == nil && info.Mode().Perm()&0200 == 0 && perm&0200 != 0 {
		if err = os.Chmod(dst, perm); err != nil {
			return err
		}
		defer func() {
			if err != nil {
				if restore := os.Chmod(dst, info.Mode().Perm()); restore != nil {
					err = errors.Join(err, restore)
				}
			}
		}()
	}
	err = renameOpenFile(f, dst)
	if err == nil || !allowMoveAside {
		return err
	}
	// Only runtime files can be in use but share delete access.
	info, statErr := os.Lstat(dst)
	if statErr != nil || !info.Mode().IsRegular() {
		return err
	}
	old := filepath.Join(dir, ".venclave.old-"+rand.Text())
	if move := os.Rename(dst, old); move != nil {
		return errors.Join(err, move)
	}
	if retry := renameOpenFile(f, dst); retry != nil {
		return errors.Join(retry, os.Rename(old, dst))
	}
	_ = os.Remove(old) // a loaded DLL may remain open until process exit
	return nil
}

func renameOpenFile(f *os.File, dst string) error {
	name, err := syscall.UTF16FromString(dst)
	if err != nil {
		return err
	}
	// FILE_RENAME_INFO ends in a variable-length UTF-16 name.
	type renameInfo struct {
		Replace uint32
		Root    uintptr
		Length  uint32
		Name    [1]uint16
	}
	buf := make([]byte, int(unsafe.Sizeof(renameInfo{}))+2*len(name))
	info := (*renameInfo)(unsafe.Pointer(&buf[0]))
	info.Replace = 1
	info.Length = uint32(2 * (len(name) - 1))
	copy(unsafe.Slice(&info.Name[0], len(name)), name)
	const fileRenameInfo = 3
	if ok, _, e := setFileInfo.Call(f.Fd(), fileRenameInfo, uintptr(unsafe.Pointer(info)), uintptr(len(buf))); ok == 0 {
		return &os.LinkError{Op: "rename", Old: f.Name(), New: dst, Err: e}
	}
	return nil
}
