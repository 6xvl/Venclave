package main

import "testing"

func TestReadClaudeCheck(t *testing.T) {
	cases := []struct {
		name    string
		out     string
		running bool
		clear   bool
		procs   int
	}{
		{"closed", "NOT_RUNNING", false, true, 0},
		{"closed with noise", "some warning\nNOT_RUNNING", false, true, 0},
		{"open one", "PROC|1234|2026-12-28T08:47:31|C:\\x\\claude.exe\nRUNNING", true, true, 1},
		{"open two", "PROC|1|t|a\nPROC|2|t|b\nRUNNING", true, true, 2},
		{"powershell error counts as open", "ERROR: access denied", true, false, 0},
		{"blank counts as open", "", true, false, 0},
		{"garbage counts as open", "???", true, false, 0},
		{"trailing spaces and crlf", "  NOT_RUNNING  \r\n", false, true, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			running, procs, _, clear := readClaudeCheck(c.out)
			if running != c.running || clear != c.clear || len(procs) != c.procs {
				t.Fatalf("got running=%v clear=%v procs=%d, want running=%v clear=%v procs=%d",
					running, clear, len(procs), c.running, c.clear, c.procs)
			}
		})
	}
}
