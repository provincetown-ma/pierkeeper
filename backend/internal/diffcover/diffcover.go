// Package diffcover measures how many of the lines that a change adds are
// covered by tests. It reads a unified diff and coverage files (a Go
// coverprofile and lcov). It does not use the network.
package diffcover

import (
	"bufio"
	"fmt"
	"io"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// Coverage maps a file to its executable lines. The value is true when tests
// run the line. Paths are relative to the repo root.
type Coverage map[string]map[int]bool

// Merge adds the lines of other to c. A line is covered when either side
// covers it.
func (c Coverage) Merge(other Coverage) {
	for file, lines := range other {
		for line, covered := range lines {
			c.mark(file, line, covered)
		}
	}
}

func (c Coverage) mark(file string, line int, covered bool) {
	m := c[file]
	if m == nil {
		m = map[int]bool{}
		c[file] = m
	}
	m[line] = m[line] || covered
}

func newScanner(r io.Reader) *bufio.Scanner {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	return sc
}

// ParseUnifiedDiff returns the added line numbers per file from the output of
// `git diff -U0 --no-color --no-renames <base> <head>`. It uses the path on
// the "+++ b/" side. It ignores deleted files and binary files.
func ParseUnifiedDiff(r io.Reader) (map[string]map[int]bool, error) {
	added := map[string]map[int]bool{}
	sc := newScanner(r)
	var file string // the current file; "" when it is deleted or binary
	next := 0       // the number of the next line on the new side
	inHunk := false
	lineNo := 0
	for sc.Scan() {
		lineNo++
		l := sc.Text()
		switch {
		case strings.HasPrefix(l, "diff --git "):
			file, inHunk = "", false
		case !inHunk && strings.HasPrefix(l, "+++ "):
			p, err := diffPath(strings.TrimPrefix(l, "+++ "))
			if err != nil {
				return nil, fmt.Errorf("line %d: %w", lineNo, err)
			}
			file = p
		case !inHunk && strings.HasPrefix(l, "--- "):
			// The old side. The "+++" line names the file.
		case strings.HasPrefix(l, "@@ "):
			start, err := hunkStart(l)
			if err != nil {
				return nil, fmt.Errorf("line %d: %w", lineNo, err)
			}
			next, inHunk = start, true
		case inHunk && strings.HasPrefix(l, "+"):
			if file != "" {
				if added[file] == nil {
					added[file] = map[int]bool{}
				}
				added[file][next] = true
			}
			next++
		case inHunk && strings.HasPrefix(l, " "):
			next++
		case inHunk && (strings.HasPrefix(l, "-") || strings.HasPrefix(l, `\`)):
			// A removed line, or "\ No newline at end of file".
		default:
			// An extended header line (index, mode, "Binary files ... differ").
			inHunk = false
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return added, nil
}

// diffPath reads the path of a "+++ " line. It returns "" for /dev/null.
func diffPath(s string) (string, error) {
	if i := strings.IndexByte(s, '\t'); i >= 0 {
		s = s[:i]
	}
	if strings.HasPrefix(s, `"`) {
		u, err := strconv.Unquote(s)
		if err != nil {
			return "", fmt.Errorf("bad quoted path %s: %w", s, err)
		}
		s = u
	}
	if s == "/dev/null" {
		return "", nil
	}
	return strings.TrimPrefix(s, "b/"), nil
}

// hunkStart reads the first new-side line number from "@@ -a,b +c,d @@".
func hunkStart(l string) (int, error) {
	fields := strings.Fields(l)
	if len(fields) < 3 || !strings.HasPrefix(fields[2], "+") {
		return 0, fmt.Errorf("bad hunk header %q", l)
	}
	spec := strings.TrimPrefix(fields[2], "+")
	if i := strings.IndexByte(spec, ','); i >= 0 {
		spec = spec[:i]
	}
	n, err := strconv.Atoi(spec)
	if err != nil {
		return 0, fmt.Errorf("bad hunk header %q", l)
	}
	return n, nil
}

// ParseGoProfile reads a Go -coverprofile (mode set, count or atomic). It maps
// an import path under modulePath to a repo path under moduleDir. A line is
// executable when a block with statements spans it. It is covered when one
// such block ran. The profile from -coverpkg=./... repeats blocks; a line is
// covered when any copy ran.
func ParseGoProfile(r io.Reader, modulePath, moduleDir string) (Coverage, error) {
	cov := Coverage{}
	sc := newScanner(r)
	prefix := strings.TrimSuffix(modulePath, "/") + "/"
	lineNo := 0
	for sc.Scan() {
		lineNo++
		l := strings.TrimSpace(sc.Text())
		if l == "" || strings.HasPrefix(l, "mode:") {
			continue
		}
		colon := strings.LastIndexByte(l, ':')
		if colon < 0 {
			return nil, fmt.Errorf("line %d: bad profile line %q", lineNo, l)
		}
		file, rest := l[:colon], l[colon+1:]
		var sl, sCol, el, eCol, stmts, count int
		if _, err := fmt.Sscanf(rest, "%d.%d,%d.%d %d %d", &sl, &sCol, &el, &eCol, &stmts, &count); err != nil {
			return nil, fmt.Errorf("line %d: bad profile line %q: %w", lineNo, l, err)
		}
		if stmts <= 0 {
			continue
		}
		if strings.HasPrefix(file, prefix) {
			file = path.Join(moduleDir, strings.TrimPrefix(file, prefix))
		}
		for n := sl; n <= el; n++ {
			cov.mark(file, n, count > 0)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return cov, nil
}

// ParseLcov reads an lcov file (SF: and DA: records). A relative SF path is
// relative to root, a directory relative to the repo root (for example
// "web"). An absolute SF path is made relative to repoAbs, the absolute path
// of the repo root.
func ParseLcov(r io.Reader, root, repoAbs string) (Coverage, error) {
	cov := Coverage{}
	sc := newScanner(r)
	var file string
	lineNo := 0
	for sc.Scan() {
		lineNo++
		l := strings.TrimSpace(sc.Text())
		switch {
		case strings.HasPrefix(l, "SF:"):
			p := strings.TrimPrefix(l, "SF:")
			if filepath.IsAbs(p) {
				rel, err := filepath.Rel(repoAbs, p)
				if err != nil {
					return nil, fmt.Errorf("line %d: %w", lineNo, err)
				}
				p = rel
			} else {
				p = filepath.Join(root, p)
			}
			file = filepath.ToSlash(filepath.Clean(p))
		case strings.HasPrefix(l, "DA:"):
			if file == "" {
				return nil, fmt.Errorf("line %d: DA record before SF record", lineNo)
			}
			parts := strings.Split(strings.TrimPrefix(l, "DA:"), ",")
			if len(parts) < 2 {
				return nil, fmt.Errorf("line %d: bad DA record %q", lineNo, l)
			}
			n, err1 := strconv.Atoi(parts[0])
			hits, err2 := strconv.ParseInt(parts[1], 10, 64)
			if err1 != nil || err2 != nil {
				return nil, fmt.Errorf("line %d: bad DA record %q", lineNo, l)
			}
			cov.mark(file, n, hits > 0)
		case l == "end_of_record":
			file = ""
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return cov, nil
}

// DefaultExclude is true for files that the check does not measure: generated
// code, tests, the web test harness, and files that are not Go or TypeScript.
func DefaultExclude(p string) bool {
	switch {
	case p == "backend/internal/api/gen.go",
		strings.HasPrefix(p, "backend/internal/db/gen/"),
		strings.HasPrefix(p, "packages/core/src/generated/"),
		strings.HasPrefix(p, "web/src/test/"),
		strings.HasSuffix(p, "_test.go"),
		strings.HasSuffix(p, ".test.ts"),
		strings.HasSuffix(p, ".test.tsx"):
		return true
	}
	ext := path.Ext(p)
	return ext != ".go" && ext != ".ts" && ext != ".tsx"
}

// FileReport is the result for one file.
type FileReport struct {
	Path      string
	Covered   int
	Total     int
	Uncovered []int // sorted line numbers
}

// Report is the result of Compute.
type Report struct {
	Covered int
	Total   int
	Files   []FileReport // only files with executable added lines, sorted by path
}

// Percent is the share of executable added lines that tests cover. It is 100
// when no executable line was added.
func (r Report) Percent() float64 {
	if r.Total == 0 {
		return 100
	}
	return 100 * float64(r.Covered) / float64(r.Total)
}

// Passes is true when no executable line was added, or when the percent is at
// least min. It compares integers, so exactly min passes.
func (r Report) Passes(min float64) bool {
	return r.Total == 0 || float64(r.Covered)*100 >= min*float64(r.Total)
}

// Compute checks each added line against the coverage. A line that the
// coverage does not list is not executable and does not count.
func Compute(added map[string]map[int]bool, coverage Coverage, exclude func(path string) bool) Report {
	var rep Report
	for file, lines := range added {
		if exclude != nil && exclude(file) {
			continue
		}
		cov := coverage[file]
		fr := FileReport{Path: file}
		for n := range lines {
			covered, ok := cov[n]
			if !ok {
				continue
			}
			fr.Total++
			if covered {
				fr.Covered++
			} else {
				fr.Uncovered = append(fr.Uncovered, n)
			}
		}
		if fr.Total == 0 {
			continue
		}
		sort.Ints(fr.Uncovered)
		rep.Covered += fr.Covered
		rep.Total += fr.Total
		rep.Files = append(rep.Files, fr)
	}
	sort.Slice(rep.Files, func(i, j int) bool { return rep.Files[i].Path < rep.Files[j].Path })
	return rep
}

// Ranges writes sorted line numbers as ranges: "12-15, 40".
func Ranges(lines []int) string {
	var parts []string
	for i := 0; i < len(lines); {
		j := i
		for j+1 < len(lines) && lines[j+1] == lines[j]+1 {
			j++
		}
		if i == j {
			parts = append(parts, strconv.Itoa(lines[i]))
		} else {
			parts = append(parts, fmt.Sprintf("%d-%d", lines[i], lines[j]))
		}
		i = j + 1
	}
	return strings.Join(parts, ", ")
}
