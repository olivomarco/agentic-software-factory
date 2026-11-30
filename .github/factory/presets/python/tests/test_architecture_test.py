import importlib.util
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("architecture", Path(__file__).with_name("test_architecture.py"))
architecture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(architecture)


class ArchitectureImportsTest(unittest.TestCase):
    def test_imports_respect_layers(self):
        cases = [
            ("domain/rules.py", "from ..api import handlers", False),
            ("domain/rules.py", "from app import api", False),
            ("domain/rules.py", "from .. import api", False),
            ("domain/nested/rules.py", "from ...api import handlers", False),
            ("domain/__init__.py", "from ..api import handlers", False),
            ("domain/rules.py", "import app.api.handlers", False),
            ("domain/rules.py", "from app.services import worker", False),
            ("domain/rules.py", "from . import rules", True),
            ("services/worker.py", "from ..domain import rules", True),
            ("api/handlers.py", "from app.services import worker", True),
            ("domain/rules.py", "from pathlib import Path", True),
        ]
        with tempfile.TemporaryDirectory() as directory:
            original = architecture.APP
            architecture.APP = Path(directory) / "app"
            self.addCleanup(setattr, architecture, "APP", original)
            for name, source, allowed in cases:
                with self.subTest(source=source, name=name):
                    path = architecture.APP / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(source)
                    if allowed:
                        architecture.test_layers_point_the_right_way()
                    else:
                        with self.assertRaises(AssertionError):
                            architecture.test_layers_point_the_right_way()
                    path.unlink()


if __name__ == "__main__":
    unittest.main()
