package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// venclaveVersion is the single source of truth for this build's version. build.ps1 stamps the
// same number into venclave.rc.
const venclaveVersion = "0.1.3"

const (
	updateRepo    = "6xvl/Venclave"
	updateAsset   = "VenclaveInstaller.exe"
	skipUpdateEnv = "VENCLAVE_NO_UPDATE"
)

// checkForUpdate runs once when the window opens. If a strictly newer release is on GitHub it
// downloads that installer and starts it, returning true so the caller exits. Any problem, no
// network, or a private/removed repo returns false and the current installer just runs.
func checkForUpdate() bool {
	if os.Getenv(skipUpdateEnv) == "1" {
		return false
	}
	// Only the normal, non-elevated launch self-updates. Running a freshly downloaded exe with
	// administrator rights would be an escalation if the download were ever tampered with.
	if adminPart {
		return false
	}
	logStep("checking for a newer Venclave")
	tag, url, size, err := latestRelease(5 * time.Second)
	if err != nil {
		logStep("update check skipped: %v", err)
		return false
	}
	if !newerVersion(venclaveVersion, tag) {
		logStep("Venclave %s is current", venclaveVersion)
		return false
	}
	logStep("a newer Venclave is out: %s", tag)
	path, err := downloadInstaller(url, size, 90*time.Second)
	if err != nil {
		logStep("update download skipped: %v", err)
		return false
	}
	cmd := exec.Command(path)
	cmd.Env = append(os.Environ(), skipUpdateEnv+"=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{}
	if err := cmd.Start(); err != nil {
		logStep("could not start the newer Venclave: %v", err)
		return false
	}
	logStep("started the newer Venclave %s", tag)
	return true
}

func latestRelease(timeout time.Duration) (tag, assetURL string, size int64, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		"https://api.github.com/repos/"+updateRepo+"/releases/latest", nil)
	if err != nil {
		return "", "", 0, err
	}
	// A generic client name, no user data, no token.
	req.Header.Set("User-Agent", "VenclaveInstaller")
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", "", 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", 0, &httpStatus{resp.StatusCode}
	}
	var body struct {
		Tag    string `json:"tag_name"`
		Assets []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
			Size int64  `json:"size"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return "", "", 0, err
	}
	for _, a := range body.Assets {
		if strings.EqualFold(a.Name, updateAsset) {
			return body.Tag, a.URL, a.Size, nil
		}
	}
	return "", "", 0, &noAssetErr{}
}

func downloadInstaller(url string, want int64, timeout time.Duration) (string, error) {
	if want <= 0 || want > 256<<20 {
		return "", &notExeErr{}
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "VenclaveInstaller")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", &httpStatus{resp.StatusCode}
	}
	// Read one byte past the expected size so a longer-than-promised body is caught, not truncated.
	data, err := io.ReadAll(io.LimitReader(resp.Body, want+1))
	if err != nil {
		return "", err
	}
	if int64(len(data)) != want || !isPEFile(data) {
		return "", &notExeErr{}
	}
	dir, err := os.MkdirTemp("", "venclave-update")
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, updateAsset)
	if err := os.WriteFile(path, data, 0o755); err != nil {
		return "", err
	}
	return path, nil
}

// isPEFile is a cheap sanity check that the download is a Windows executable, not an error page.
func isPEFile(data []byte) bool {
	return len(data) > 4096 && data[0] == 'M' && data[1] == 'Z'
}

// newerVersion reports whether tag is strictly newer than cur. A tag it cannot parse is never newer.
func newerVersion(cur, tag string) bool {
	c, okc := parseVersion(cur)
	t, okt := parseVersion(tag)
	if !okc || !okt {
		return false
	}
	for i := 0; i < 3; i++ {
		if t[i] != c[i] {
			return t[i] > c[i]
		}
	}
	return false
}

func parseVersion(s string) ([3]int, bool) {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "v")
	s = strings.TrimPrefix(s, "V")
	var out [3]int
	if s == "" {
		return out, false
	}
	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return out, false
	}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return out, false
		}
		out[i] = n
	}
	return out, true
}

type httpStatus struct{ code int }

func (e *httpStatus) Error() string { return "github returned status " + strconv.Itoa(e.code) }

type noAssetErr struct{}

func (*noAssetErr) Error() string { return "no installer asset in the latest release" }

type notExeErr struct{}

func (*notExeErr) Error() string { return "the download was not an installer" }
