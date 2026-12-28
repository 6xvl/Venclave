package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func writeTestAsar(t *testing.T, path string, files map[string][]byte) []byte {
	t.Helper()
	entries := map[string]any{}
	var data []byte
	for name, content := range files {
		entries[name] = stubFileEntry{Size: int64(len(content)), Offset: strconv.Itoa(len(data)), Integrity: fileIntegrity(content)}
		data = append(data, content...)
	}
	header, err := json.Marshal(asarHeader{Files: entries})
	if err != nil {
		t.Fatal(err)
	}
	padded := (len(header) + 3) &^ 3
	headerSize := 8 + padded
	buf := make([]byte, 16+padded+len(data))
	binary.LittleEndian.PutUint32(buf[0:4], 4)
	binary.LittleEndian.PutUint32(buf[4:8], uint32(headerSize))
	binary.LittleEndian.PutUint32(buf[8:12], uint32(headerSize-4))
	binary.LittleEndian.PutUint32(buf[12:16], uint32(len(header)))
	copy(buf[16:], header)
	copy(buf[16+padded:], data)
	if err := os.WriteFile(path, buf, 0o644); err != nil {
		t.Fatal(err)
	}
	return buf
}

func TestBuildStubAsar(t *testing.T) {
	dir := t.TempDir()
	original := filepath.Join(dir, "app.asar")
	writeTestAsar(t, original, map[string][]byte{
		"package.json": []byte(`{"name":"test","main":"old.js","extra":1}`),
		"old.js":       []byte("console.log('old')"),
	})

	stub, err := buildStubAsar(original, []byte("console.log('stub')"))
	if err != nil {
		t.Fatal(err)
	}
	stubPath := filepath.Join(dir, "stub.asar")
	if err := os.WriteFile(stubPath, stub, 0o644); err != nil {
		t.Fatal(err)
	}
	f, err := os.Open(stubPath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	root, dataBase, _, err := parseAsarHeader(f)
	if err != nil {
		t.Fatal(err)
	}
	pkg, err := findAsarNode(root, "package.json")
	if err != nil {
		t.Fatal(err)
	}
	pkgBytes, err := readAsarNodeBytes(f, dataBase, pkg)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(pkgBytes, &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed["main"] != "index.js" || parsed["name"] != "test" {
		t.Fatalf("package.json not rewritten: %s", pkgBytes)
	}
	for _, name := range []string{"index.js", "package.json"} {
		node, err := findAsarNode(root, name)
		if err != nil {
			t.Fatal(err)
		}
		if node.Integrity == nil || node.Integrity.Algorithm != "SHA256" || len(node.Integrity.Blocks) == 0 {
			t.Fatalf("%s has no integrity", name)
		}
	}
	if h1, err := asarHeaderHash(stubPath); err != nil {
		t.Fatal(err)
	} else if h2, err := asarHeaderHashBytes(stub); err != nil || h1 != h2 {
		t.Fatalf("header hash mismatch: %s %s %v", h1, h2, err)
	}
}

func TestExtractAsar(t *testing.T) {
	dir := t.TempDir()
	original := filepath.Join(dir, "app.asar")
	writeTestAsar(t, original, map[string][]byte{
		"package.json":  []byte(`{"main":"old.js"}`),
		"dir/inner.txt": []byte("inner"),
	})
	out := filepath.Join(dir, "out")
	if err := extractAsar(original, filepath.Join(dir, "unpacked"), out); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(out, "dir", "inner.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "inner" {
		t.Fatalf("got %q", got)
	}
}

func TestPatchExeHash(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "app.exe")
	oldHash := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	newHash := "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
	data := []byte("prefix-" + oldHash + "-suffix")
	if err := os.WriteFile(exe, data, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := patchExeHash(exe, oldHash, newHash); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, []byte("prefix-"+newHash+"-suffix")) {
		t.Fatalf("hash not replaced: %s", got)
	}
	if err := patchExeHash(exe, oldHash, newHash); err != nil {
		t.Fatalf("already patched should be idempotent: %v", err)
	}
}

func TestApplyAndRestoreAsar(t *testing.T) {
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
		res:            res,
		exe:            exe,
		asar:           asarPath,
		backup:         filepath.Join(res, "_app.asar"),
		extracted:      filepath.Join(res, "_app"),
		unpacked:       filepath.Join(res, "app.asar.unpacked"),
		legacyUnpacked: filepath.Join(res, "_app.asar.unpacked"),
	}
	if err := applyAsarAt(p); err != nil {
		t.Fatal(err)
	}
	stub, err := os.ReadFile(asarPath)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(stub, original) {
		t.Fatal("app.asar was not replaced")
	}
	stubHash, err := asarHeaderHashBytes(stub)
	if err != nil {
		t.Fatal(err)
	}
	exeNow, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	if string(exeNow) != "EXE-"+stubHash+"-END" {
		t.Fatalf("exe hash not patched: %s", exeNow)
	}
	if _, err := os.Stat(filepath.Join(p.extracted, "old.js")); err != nil {
		t.Fatal(err)
	}
	if err := restoreAsarAt(p); err != nil {
		t.Fatal(err)
	}
	restored, err := os.ReadFile(asarPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(restored, original) {
		t.Fatal("app.asar was not restored")
	}
	if _, err := os.Stat(p.extracted); !os.IsNotExist(err) {
		t.Fatal("extracted directory was not removed")
	}
	if _, err := os.Stat(p.backup); !os.IsNotExist(err) {
		t.Fatal("backup was not removed")
	}
	exeNow, _ = os.ReadFile(exe)
	if string(exeNow) != "EXE-"+origHash+"-END" {
		t.Fatalf("exe hash not restored: %s", exeNow)
	}
}

func writeFakeAsarWithMarker(t *testing.T, path, marker string) []byte {
	t.Helper()
	content := append(bytes.Repeat([]byte("x"), 120*1024), []byte(marker)...)
	writeTestAsar(t, path, map[string][]byte{
		"package.json": []byte(`{"name":"test","main":"old.js"}`),
		"old.js":       content,
	})
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestApplyRefreshesAfterUpdate(t *testing.T) {
	t.Setenv("VENCLAVE_TEST_NO_ACL", "1")
	for _, restore := range []bool{false, true} {
		dir := t.TempDir()
		app := filepath.Join(dir, "app")
		res := filepath.Join(app, "resources")
		if err := os.MkdirAll(filepath.Join(res, "app.asar.unpacked"), 0o755); err != nil {
			t.Fatal(err)
		}
		asarPath := filepath.Join(res, "app.asar")
		writeFakeAsarWithMarker(t, asarPath, "first")
		firstHash, err := asarHeaderHash(asarPath)
		if err != nil {
			t.Fatal(err)
		}
		exe := filepath.Join(app, "Claude.exe")
		if err := os.WriteFile(exe, []byte("EXE-"+firstHash+"-END"), 0o644); err != nil {
			t.Fatal(err)
		}
		p := asarPaths{
			res: res, exe: exe, asar: asarPath,
			backup: filepath.Join(res, "_app.asar"), extracted: filepath.Join(res, "_app"),
			unpacked: filepath.Join(res, "app.asar.unpacked"), legacyUnpacked: filepath.Join(res, "_app.asar.unpacked"),
		}
		if err := applyAsarAt(p); err != nil {
			t.Fatal(err)
		}
		// Store update: Claude's files are replaced while old backup/extract remain.
		second := writeFakeAsarWithMarker(t, asarPath, "second")
		secondHash, err := asarHeaderHash(asarPath)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(exe, []byte("EXE-"+secondHash+"-END"), 0o644); err != nil {
			t.Fatal(err)
		}
		if restore {
			if err := restoreAsarAt(p); err != nil {
				t.Fatal(err)
			}
			got, _ := os.ReadFile(asarPath)
			if !bytes.Equal(got, second) {
				t.Fatal("restore overwrote the updated original app.asar")
			}
			exeNow, _ := os.ReadFile(exe)
			if string(exeNow) != "EXE-"+secondHash+"-END" {
				t.Fatal("restore changed the updated exe")
			}
			if _, err := os.Stat(p.backup); !os.IsNotExist(err) {
				t.Fatal("stale backup was kept")
			}
			continue
		}
		if err := applyAsarAt(p); err != nil {
			t.Fatal(err)
		}
		backup, _ := os.ReadFile(p.backup)
		if !bytes.Equal(backup, second) {
			t.Fatal("backup was not refreshed from the updated app.asar")
		}
		extracted, err := os.ReadFile(filepath.Join(p.extracted, "old.js"))
		if err != nil || !bytes.HasSuffix(extracted, []byte("second")) {
			t.Fatalf("extracted app is stale: %v", err)
		}
		stub, _ := os.ReadFile(asarPath)
		stubHash, _ := asarHeaderHashBytes(stub)
		exeNow, _ := os.ReadFile(exe)
		if string(exeNow) != "EXE-"+stubHash+"-END" {
			t.Fatal("exe hash was not updated for the new version")
		}
	}
}

func TestPathInsideRejectsTraversal(t *testing.T) {
	if _, err := pathInside(t.TempDir(), "../escape"); err == nil {
		t.Fatal("traversal was accepted")
	}
}

func TestRealAsar(t *testing.T) {
	original := os.Getenv("VENCLAVE_TEST_ASAR")
	if original == "" {
		t.Skip("set VENCLAVE_TEST_ASAR to a real app.asar")
	}
	dir := t.TempDir()
	out := filepath.Join(dir, "app")
	unpacked := os.Getenv("VENCLAVE_TEST_UNPACKED")
	if unpacked == "" {
		unpacked = strings.TrimSuffix(original, ".asar") + ".unpacked"
	}
	if err := extractAsar(original, unpacked, out); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(out, ".vite", "build", "launcher.js")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(out, "node_modules", "@ant", "claude-native", "claude-native-binding.node")); err != nil {
		t.Fatal(err)
	}
	stub, err := buildStubAsar(original, asarIndexJS)
	if err != nil {
		t.Fatal(err)
	}
	stubPath := filepath.Join(dir, "stub.asar")
	if err := os.WriteFile(stubPath, stub, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := asarHeaderHash(stubPath); err != nil {
		t.Fatal(err)
	}
}
