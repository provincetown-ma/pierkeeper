package auth_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// A request never needs a town record. 401 means "no session" and nothing else. A signed-in
// person with no record in the town gets an empty answer, or the record is created on the
// first action. This guard reads the API handlers: when an `if` tests HasTownRecord() and a
// branch of it returns a 401 response, the test fails. Handlers that test HasTownRecord() for
// an empty answer, for a 403, or to create the record are allowed.
func TestNoHandlerAnswers401ForAMissingTownRecord(t *testing.T) {
	files, err := filepath.Glob(filepath.Join("..", "api", "*.go"))
	if err != nil || len(files) == 0 {
		t.Fatalf("no handler files: %v", err)
	}
	re401 := regexp.MustCompile(`401(JSON)?Response$`)
	fset := token.NewFileSet()
	checked := 0
	for _, f := range files {
		if strings.HasSuffix(f, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, f, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		ast.Inspect(file, func(n ast.Node) bool {
			ifs, ok := n.(*ast.IfStmt)
			if !ok || !mentionsCall(ifs.Cond, "HasTownRecord") {
				return true
			}
			checked++
			bad := func(node ast.Node) {
				if node == nil {
					return
				}
				ast.Inspect(node, func(m ast.Node) bool {
					if id, ok := m.(*ast.Ident); ok && re401.MatchString(id.Name) {
						t.Errorf("%s: a branch of an `if` on HasTownRecord() returns %s. A missing town record is not a 401; answer empty or create the record",
							fset.Position(id.Pos()), id.Name)
					}
					return true
				})
			}
			bad(ifs.Body)
			if ifs.Else != nil {
				bad(ifs.Else)
			}
			return true
		})
	}
	if checked < 10 {
		t.Fatalf("the guard found only %d checks of HasTownRecord(): it may not be reading the handlers", checked)
	}
}

func mentionsCall(e ast.Expr, name string) bool {
	found := false
	ast.Inspect(e, func(n ast.Node) bool {
		if c, ok := n.(*ast.CallExpr); ok {
			if s, ok := c.Fun.(*ast.SelectorExpr); ok && s.Sel.Name == name {
				found = true
			}
		}
		return !found
	})
	return found
}
