package main

import (
	"path/filepath"
	"testing"
)

func TestAsarPermissionTargetsIncludeExeDirectory(t *testing.T) {
	p := asarPaths{
		res:  `C:\Claude\app\resources`,
		exe:  `C:\Claude\app\claude.exe`,
		asar: `C:\Claude\app\resources\app.asar`,
	}
	found := false
	for _, target := range asarPermissionTargets(p) {
		if filepath.Clean(target) == filepath.Clean(`C:\Claude\app`) {
			found = true
		}
	}
	if !found {
		t.Fatal("Claude.exe's directory is not granted write access for the exe hash temp file")
	}
}
