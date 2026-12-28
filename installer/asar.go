package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

const asarBlockSize = 4 * 1024 * 1024

type asarIntegrity struct {
	Algorithm string   `json:"algorithm"`
	Hash      string   `json:"hash"`
	BlockSize int      `json:"blockSize"`
	Blocks    []string `json:"blocks"`
}

type asarNode struct {
	Size      int64                      `json:"size"`
	Offset    string                     `json:"offset"`
	Unpacked  bool                       `json:"unpacked,omitempty"`
	Integrity *asarIntegrity             `json:"integrity,omitempty"`
	Files     map[string]json.RawMessage `json:"files,omitempty"`
}

type asarHeader struct {
	Files map[string]any `json:"files"`
}

type stubFileEntry struct {
	Size      int64          `json:"size"`
	Offset    string         `json:"offset"`
	Integrity *asarIntegrity `json:"integrity"`
}

func parseAsarHeader(f *os.File) (*asarNode, int64, []byte, error) {
	prefix := make([]byte, 16)
	if _, err := io.ReadFull(f, prefix); err != nil {
		return nil, 0, nil, err
	}
	headerSize := binary.LittleEndian.Uint32(prefix[4:8])
	jsonLen := binary.LittleEndian.Uint32(prefix[12:16])
	if jsonLen > 64*1024*1024 {
		return nil, 0, nil, fmt.Errorf("asar header is too large: %d", jsonLen)
	}
	raw := make([]byte, jsonLen)
	if _, err := io.ReadFull(f, raw); err != nil {
		return nil, 0, nil, err
	}
	var root asarNode
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil, 0, nil, fmt.Errorf("app.asar header: %w", err)
	}
	return &root, int64(8) + int64(headerSize), raw, nil
}

func asarHeaderHash(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	_, _, raw, err := parseAsarHeader(f)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

func asarHeaderHashBytes(data []byte) (string, error) {
	if len(data) < 16 {
		return "", errors.New("asar is too short")
	}
	jsonLen := int(binary.LittleEndian.Uint32(data[12:16]))
	if jsonLen < 0 || 16+jsonLen > len(data) {
		return "", errors.New("asar header length is invalid")
	}
	sum := sha256.Sum256(data[16 : 16+jsonLen])
	return hex.EncodeToString(sum[:]), nil
}

func asarHash(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func fileIntegrity(data []byte) *asarIntegrity {
	blocks := make([]string, 0, (len(data)+asarBlockSize-1)/asarBlockSize)
	for start := 0; start < len(data); start += asarBlockSize {
		end := start + asarBlockSize
		if end > len(data) {
			end = len(data)
		}
		blocks = append(blocks, asarHash(data[start:end]))
	}
	if len(blocks) == 0 {
		blocks = []string{asarHash(nil)}
	}
	return &asarIntegrity{Algorithm: "SHA256", Hash: asarHash(data), BlockSize: asarBlockSize, Blocks: blocks}
}

func findAsarNode(root *asarNode, parts ...string) (*asarNode, error) {
	node := root
	for _, part := range parts {
		raw, ok := node.Files[part]
		if !ok {
			return nil, fmt.Errorf("app.asar has no %s", strings.Join(parts, "/"))
		}
		var next asarNode
		if err := json.Unmarshal(raw, &next); err != nil {
			return nil, err
		}
		node = &next
	}
	return node, nil
}

func readAsarNodeBytes(f *os.File, dataBase int64, node *asarNode) ([]byte, error) {
	if node.Unpacked {
		return nil, errors.New("unpacked asar entry")
	}
	offset, err := strconv.ParseInt(node.Offset, 10, 64)
	if err != nil {
		return nil, err
	}
	data := make([]byte, node.Size)
	if _, err := f.ReadAt(data, dataBase+offset); err != nil {
		return nil, err
	}
	return data, nil
}

func buildStubAsar(originalPath string, index []byte) ([]byte, error) {
	f, err := os.Open(originalPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	root, dataBase, _, err := parseAsarHeader(f)
	if err != nil {
		return nil, err
	}
	pkgNode, err := findAsarNode(root, "package.json")
	if err != nil {
		return nil, err
	}
	pkgBytes, err := readAsarNodeBytes(f, dataBase, pkgNode)
	if err != nil {
		return nil, err
	}
	var pkg map[string]json.RawMessage
	if err := json.Unmarshal(pkgBytes, &pkg); err != nil {
		return nil, err
	}
	pkg["main"] = json.RawMessage(`"index.js"`)
	pkgBytes, err = json.Marshal(pkg)
	if err != nil {
		return nil, err
	}

	header := asarHeader{Files: map[string]any{
		"index.js":     stubFileEntry{Size: int64(len(index)), Offset: "0", Integrity: fileIntegrity(index)},
		"package.json": stubFileEntry{Size: int64(len(pkgBytes)), Offset: strconv.Itoa(len(index)), Integrity: fileIntegrity(pkgBytes)},
	}}
	headerBytes, err := json.Marshal(header)
	if err != nil {
		return nil, err
	}
	paddedLen := (len(headerBytes) + 3) &^ 3
	headerSize := 8 + paddedLen
	out := make([]byte, 16+paddedLen+len(index)+len(pkgBytes))
	binary.LittleEndian.PutUint32(out[0:4], 4)
	binary.LittleEndian.PutUint32(out[4:8], uint32(headerSize))
	binary.LittleEndian.PutUint32(out[8:12], uint32(headerSize-4))
	binary.LittleEndian.PutUint32(out[12:16], uint32(len(headerBytes)))
	copy(out[16:], headerBytes)
	copy(out[16+paddedLen:], index)
	copy(out[16+paddedLen+len(index):], pkgBytes)
	return out, nil
}

func pathInside(base, rel string) (string, error) {
	clean := filepath.Clean(rel)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) || filepath.IsAbs(clean) {
		return "", fmt.Errorf("unsafe asar path: %s", rel)
	}
	dest := filepath.Join(base, clean)
	back, err := filepath.Rel(base, dest)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("unsafe asar path: %s", rel)
	}
	return dest, nil
}

func copyFile(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	return atomicCopyFile(src, dst, info.Mode().Perm())
}

func validateAsarPayload(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	root, dataBase, _, err := parseAsarHeader(f)
	if err != nil {
		return err
	}
	var walk func(*asarNode, string) error
	walk = func(node *asarNode, prefix string) error {
		for name, raw := range node.Files {
			var child asarNode
			if err := json.Unmarshal(raw, &child); err != nil {
				return err
			}
			rel := filepath.Join(prefix, name)
			if child.Files != nil {
				if err := walk(&child, rel); err != nil {
					return err
				}
				continue
			}
			if child.Unpacked {
				continue
			}
			offset, err := strconv.ParseInt(child.Offset, 10, 64)
			if err != nil || offset < 0 || child.Size < 0 {
				return fmt.Errorf("asar entry %s has an invalid offset or size", rel)
			}
			if dataBase+offset+child.Size > info.Size() {
				return fmt.Errorf("asar entry %s is outside the file", rel)
			}
			if child.Integrity != nil && child.Integrity.Hash != "" {
				sum := sha256.New()
				if _, err := io.Copy(sum, io.NewSectionReader(f, dataBase+offset, child.Size)); err != nil {
					return err
				}
				if !strings.EqualFold(hex.EncodeToString(sum.Sum(nil)), child.Integrity.Hash) {
					return fmt.Errorf("asar entry %s failed its integrity hash", rel)
				}
			}
		}
		return nil
	}
	return walk(root, "")
}

func validateExtractedAsar(asarPath, outDir string) error {
	f, err := os.Open(asarPath)
	if err != nil {
		return err
	}
	defer f.Close()
	root, _, _, err := parseAsarHeader(f)
	if err != nil {
		return err
	}
	var walk func(*asarNode, string) error
	walk = func(node *asarNode, prefix string) error {
		for name, raw := range node.Files {
			var child asarNode
			if err := json.Unmarshal(raw, &child); err != nil {
				return err
			}
			rel := filepath.Join(prefix, name)
			if child.Files != nil {
				if err := walk(&child, rel); err != nil {
					return err
				}
				continue
			}
			dest, err := pathInside(outDir, rel)
			if err != nil {
				return err
			}
			info, err := os.Stat(dest)
			if err != nil || info.IsDir() {
				return fmt.Errorf("extracted app is missing %s", rel)
			}
			if !child.Unpacked && info.Size() != child.Size {
				return fmt.Errorf("extracted app has an incomplete %s", rel)
			}
		}
		return nil
	}
	return walk(root, "")
}

func extractAsar(asarPath, unpackedDir, outDir string) error {
	f, err := os.Open(asarPath)
	if err != nil {
		return err
	}
	defer f.Close()
	root, dataBase, _, err := parseAsarHeader(f)
	if err != nil {
		return err
	}
	var walk func(node *asarNode, prefix string) error
	walk = func(node *asarNode, prefix string) error {
		for name, raw := range node.Files {
			var child asarNode
			if err := json.Unmarshal(raw, &child); err != nil {
				return err
			}
			rel := filepath.Join(prefix, name)
			if child.Files != nil {
				if err := walk(&child, rel); err != nil {
					return err
				}
				continue
			}
			dest, err := pathInside(outDir, rel)
			if err != nil {
				return err
			}
			if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
				return err
			}
			if child.Unpacked {
				if err := copyFile(filepath.Join(unpackedDir, rel), dest); err != nil {
					return fmt.Errorf("unpacked file %s: %w", rel, err)
				}
				continue
			}
			offset, err := strconv.ParseInt(child.Offset, 10, 64)
			if err != nil {
				return err
			}
			out, err := os.Create(dest)
			if err != nil {
				return err
			}
			n, copyErr := io.Copy(out, io.NewSectionReader(f, dataBase+offset, child.Size))
			if closeErr := out.Close(); copyErr == nil {
				copyErr = closeErr
			}
			if copyErr != nil {
				return copyErr
			}
			if n != child.Size {
				return fmt.Errorf("short read for %s: got %d of %d bytes", rel, n, child.Size)
			}
		}
		return nil
	}
	return walk(root, "")
}

func patchExeHash(exePath, fromHash, toHash string) error {
	if fromHash == toHash {
		return nil
	}
	data, err := os.ReadFile(exePath)
	if err != nil {
		return err
	}
	from := []byte(fromHash)
	to := []byte(toHash)
	count := bytes.Count(data, from)
	if count == 0 {
		if bytes.Count(data, to) == 1 {
			return nil
		}
		return fmt.Errorf("integrity hash %s not found in Claude.exe", fromHash)
	}
	if count != 1 {
		return fmt.Errorf("integrity hash %s found %d times in Claude.exe", fromHash, count)
	}
	patched := bytes.Replace(data, from, to, 1)
	info, err := os.Stat(exePath)
	if err != nil {
		return err
	}
	return atomicWriteFile(exePath, patched, info.Mode().Perm())
}
