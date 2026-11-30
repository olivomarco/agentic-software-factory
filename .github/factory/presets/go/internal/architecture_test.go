// Checks the scriptable rules in ARCHITECTURE.md: services never import handlers.
package internal_test

import (
	"os/exec"
	"strings"
	"testing"
)

func TestServicesNeverImportHandlers(t *testing.T) {
	out, err := exec.Command("go", "list", "-f", `{{.ImportPath}} {{join .Imports " "}}`, "./...").Output()
	if err != nil {
		t.Fatalf("go list: %v", err)
	}
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 || !strings.Contains(fields[0], "/internal/service") {
			continue
		}
		for _, imp := range fields[1:] {
			if strings.Contains(imp, "/internal/handler") {
				t.Errorf("%s imports %s", fields[0], imp)
			}
		}
	}
}
