"""Checks the scriptable layer rules in ARCHITECTURE.md by walking imports."""
import ast
from pathlib import Path

APP = Path(__file__).resolve().parent.parent / "app"

# layer -> app layers it may import. Everything else under app/ is forbidden.
ALLOWED = {
    "api": {"api", "services", "domain"},
    "services": {"services", "domain", "adapters"},
    "adapters": {"adapters", "domain"},
    "domain": {"domain"},
}


def imports(path):
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Import):
            yield from (a.name for a in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            yield node.module


def app_layer(module):
    parts = module.split(".")
    return parts[1] if parts[0] == "app" and len(parts) > 1 else None


def test_layers_point_the_right_way():
    for layer, allowed in ALLOWED.items():
        for path in (APP / layer).rglob("*.py"):
            for module in imports(path):
                target = app_layer(module)
                assert target is None or target in allowed, (
                    f"{path.relative_to(APP.parent)} ({layer}) imports {module}"
                )
