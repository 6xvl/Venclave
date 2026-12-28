package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

func asarState(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	root, dataBase, _, err := parseAsarHeader(f)
	if err != nil {
		return "", err
	}
	pkgNode, err := findAsarNode(root, "package.json")
	if err != nil {
		return "", err
	}
	pkgBytes, err := readAsarNodeBytes(f, dataBase, pkgNode)
	if err != nil {
		return "", err
	}
	var pkg map[string]any
	if err := json.Unmarshal(pkgBytes, &pkg); err != nil || pkg == nil {
		return "", fmt.Errorf("%s package.json is invalid", path)
	}
	if len(root.Files) == 2 {
		if _, hasIndex := root.Files["index.js"]; hasIndex {
			if main, _ := pkg["main"].(string); main == "index.js" {
				return "stub", nil
			}
		}
	}
	return "original", nil
}

func validOriginalAsar(path string) bool {
	state, err := asarState(path)
	return err == nil && state == "original"
}

func validStubAsar(path string) bool {
	state, err := asarState(path)
	return err == nil && state == "stub"
}

func extractedAppValid(dir string) bool {
	pkg, err := os.ReadFile(filepath.Join(dir, "package.json"))
	if err != nil {
		return false
	}
	var parsed map[string]any
	return json.Unmarshal(pkg, &parsed) == nil && parsed != nil
}

func exeContainsHash(exePath, hash string) bool {
	data, err := os.ReadFile(exePath)
	if err != nil {
		return false
	}
	return bytes.Count(data, []byte(hash)) == 1
}

func setExeHash(exePath, target string, candidates ...string) error {
	data, err := os.ReadFile(exePath)
	if err != nil {
		return err
	}
	if bytes.Count(data, []byte(target)) == 1 {
		return nil
	}
	for _, candidate := range candidates {
		if candidate == "" || candidate == target {
			continue
		}
		if bytes.Count(data, []byte(candidate)) == 1 {
			return patchExeHash(exePath, candidate, target)
		}
	}
	return errors.New("Claude.exe does not contain the expected integrity hash")
}
