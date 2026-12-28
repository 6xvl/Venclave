package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestNewerVersion(t *testing.T) {
	cases := []struct {
		cur, tag string
		want     bool
	}{
		{"0.1.2", "0.1.3", true},
		{"0.1.2", "v0.1.3", true},
		{"0.1.3", "0.1.3", false},
		{"0.1.3", "0.1.2", false},
		{"0.1.3", "0.2.0", true},
		{"0.1.3", "1.0.0", true},
		{"0.9.9", "1.0.0", true},
		{"0.1.3", "0.1", false},
		{"0.1.3", "0.1.4-beta", false},
		{"0.1.3", "", false},
		{"0.1.3", "garbage", false},
		{"0.1.3", "0.1.3.1", false},
		{"0.1.0", "0.1.10", true},
	}
	for _, c := range cases {
		if got := newerVersion(c.cur, c.tag); got != c.want {
			t.Errorf("newerVersion(%q,%q)=%v want %v", c.cur, c.tag, got, c.want)
		}
	}
}

func TestIsPEFile(t *testing.T) {
	big := make([]byte, 5000)
	big[0], big[1] = 'M', 'Z'
	if !isPEFile(big) {
		t.Fatal("a real MZ exe was rejected")
	}
	if isPEFile([]byte("MZ")) {
		t.Fatal("a tiny file passed")
	}
	if isPEFile([]byte("<html>not an exe, an error page</html>")) {
		t.Fatal("an html error page passed")
	}
	zero := make([]byte, 5000)
	if isPEFile(zero) {
		t.Fatal("a file without the MZ header passed")
	}
}

func TestSkipUpdateEnvStopsCheck(t *testing.T) {
	t.Setenv("APPDATA", t.TempDir())
	t.Setenv(skipUpdateEnv, "1")
	if checkForUpdate() {
		t.Fatal("checkForUpdate ran despite the skip flag")
	}
}

func TestDownloadInstaller(t *testing.T) {
	good := make([]byte, 5000)
	good[0], good[1] = 'M', 'Z'
	serve := func(status int, body []byte) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(status)
			w.Write(body)
		}))
	}

	s1 := serve(200, good)
	defer s1.Close()
	if path, err := downloadInstaller(s1.URL, int64(len(good)), 5*time.Second); err != nil || path == "" {
		t.Fatalf("a correct download failed: %v", err)
	}

	s2 := serve(200, good)
	defer s2.Close()
	if _, err := downloadInstaller(s2.URL, int64(len(good))+10, 5*time.Second); err == nil {
		t.Fatal("a size that did not match the release was accepted")
	}

	longer := make([]byte, 6000)
	longer[0], longer[1] = 'M', 'Z'
	s3 := serve(200, longer)
	defer s3.Close()
	if _, err := downloadInstaller(s3.URL, 5000, 5*time.Second); err == nil {
		t.Fatal("an oversized body was accepted")
	}

	html := []byte("<html>404 not found, an error page padded out to look large enough .....")
	htmlBig := append(html, make([]byte, 5000)...)
	s4 := serve(200, htmlBig)
	defer s4.Close()
	if _, err := downloadInstaller(s4.URL, int64(len(htmlBig)), 5*time.Second); err == nil {
		t.Fatal("a non-exe body was accepted")
	}

	s5 := serve(404, nil)
	defer s5.Close()
	if _, err := downloadInstaller(s5.URL, 5000, 5*time.Second); err == nil {
		t.Fatal("a 404 was accepted")
	}

	if _, err := downloadInstaller("http://127.0.0.1:0/x", 0, 5*time.Second); err == nil {
		t.Fatal("a zero expected size was accepted")
	}
}
