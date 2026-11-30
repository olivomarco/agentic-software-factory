// Checks the scriptable rules in ARCHITECTURE.md.
use std::fs;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

fn src_files() -> Vec<PathBuf> {
    let mut files = Vec::new();
    sources(&root().join("src"), &mut files);
    files
}

#[test]
fn layers_library_never_depends_on_the_binary() {
    for file in src_files() {
        if file.file_name().is_some_and(|n| n == "main.rs") {
            continue;
        }
        let text = fs::read_to_string(&file).unwrap();
        assert!(!text.contains("mod main"), "{}", file.display());
        assert!(!text.contains("crate::main"), "{}", file.display());
    }
}

#[test]
fn tests_live_in_tests_dir_not_inline() {
    for file in src_files() {
        let text = fs::read_to_string(&file).unwrap();
        assert!(!text.contains("#[cfg(test)]"), "{}", file.display());
    }
}
