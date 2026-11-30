// Checks the scriptable rules in ARCHITECTURE.md: services never import handlers.
package internal_test

import (
	"os/exec"
	"strings"
	"testing"
)

func inLayer(importPath, layer string) bool {
	return strings.HasSuffix(importPath, layer) || strings.Contains(importPath, layer+"/")
}

func TestServicesNeverImportHandlers(t *testing.T) {
	out, err := exec.Command("go", "list", "-f", `{{.ImportPath}} {{join .Imports " "}}`, "./...").Output()
	if err != nil {
		t.Fatalf("go list: %v", err)
	}
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 || !inLayer(fields[0], "/internal/service") {
			continue
		}
		for _, imp := range fields[1:] {
			if inLayer(imp, "/internal/handler") {
				t.Errorf("%s imports %s", fields[0], imp)
			}
		}
	}
}

func TestLayerPathsUseDirectoryBoundaries(t *testing.T) {
	for _, tc := range []struct {
		path, layer string
		want        bool
	}{
		{"example.test/app/internal/service", "/internal/service", true},
		{"example.test/app/internal/service/child", "/internal/service", true},
		{"example.test/app/internal/serviceconfig", "/internal/service", false},
		{"example.test/app/internal/handler", "/internal/handler", true},
		{"example.test/app/internal/handler/child", "/internal/handler", true},
		{"example.test/app/internal/handlerutil", "/internal/handler", false},
	} {
		if got := inLayer(tc.path, tc.layer); got != tc.want {
			t.Errorf("inLayer(%q, %q) = %t, want %t", tc.path, tc.layer, got, tc.want)
		}
	}
}
