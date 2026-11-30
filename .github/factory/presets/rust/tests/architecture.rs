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

fn is_identifier_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_'
}

fn contains_identifier(text: &str, identifier: &str) -> bool {
    text.match_indices(identifier).any(|(start, _)| {
        let before = text[..start].chars().next_back();
        let after = text[start + identifier.len()..].chars().next();
        !before.is_some_and(is_identifier_char) && !after.is_some_and(is_identifier_char)
    })
}

fn declares_main_module(text: &str) -> bool {
    text.match_indices("mod").any(|(start, _)| {
        let before = text[..start].chars().next_back();
        if before.is_some_and(is_identifier_char) {
            return false;
        }

        let after_mod = &text[start + "mod".len()..];
        if !after_mod.chars().next().is_some_and(char::is_whitespace) {
            return false;
        }
        let rest = after_mod.trim_start();
        rest.strip_prefix("main").is_some_and(|suffix| {
            suffix.chars().next().is_none_or(|next| !is_identifier_char(next))
        })
    })
}

fn references_binary(text: &str) -> bool {
    declares_main_module(text) || contains_identifier(text, "crate::main")
}

fn contains_test_cfg(attribute: &str) -> bool {
    let chars: Vec<char> = attribute.chars().collect();
    let mut index = 0;
    let mut in_string = false;
    let mut escaped = false;

    while index < chars.len() {
        let ch = chars[index];
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            index += 1;
            continue;
        }
        if ch == '"' {
            in_string = true;
            index += 1;
            continue;
        }
        if chars[index..].starts_with(&['t', 'e', 's', 't']) {
            let before = index.checked_sub(1).and_then(|i| chars.get(i));
            let after = chars.get(index + "test".len());
            if !before.is_some_and(|ch| is_identifier_char(*ch))
                && !after.is_some_and(|ch| is_identifier_char(*ch))
            {
                return true;
            }
        }
        index += 1;
    }

    false
}

fn strip_comments_and_strings(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut code = bytes.to_vec();
    let mut index = 0;

    while index < bytes.len() {
        let start = index;
        let mut skip = false;
        if bytes[index..].starts_with(b"//") {
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
            skip = true;
        } else if bytes[index..].starts_with(b"/*") {
            index += 2;
            let mut depth = 1;
            while index < bytes.len() && depth > 0 {
                if bytes[index..].starts_with(b"/*") {
                    depth += 1;
                    index += 2;
                } else if bytes[index..].starts_with(b"*/") {
                    depth -= 1;
                    index += 2;
                } else {
                    index += 1;
                }
            }
            skip = true;
        } else {
            let raw_start = if bytes[index..].starts_with(b"br") {
                Some(index + 2)
            } else if bytes[index..].starts_with(b"r") {
                Some(index + 1)
            } else {
                None
            };
            if let Some(mut quote) = raw_start {
                while quote < bytes.len() && bytes[quote] == b'#' {
                    quote += 1;
                }
                if quote < bytes.len() && bytes[quote] == b'"' {
                    let hashes = quote - raw_start.unwrap();
                    let closing = vec![b'#'; hashes];
                    let mut end = quote + 1;
                    while end < bytes.len()
                        && !(bytes[end] == b'"' && bytes[end + 1..].starts_with(&closing))
                    {
                        end += 1;
                    }
                    index = (end + 1 + hashes).min(bytes.len());
                    skip = true;
                }
            }

            if !skip {
                let quote = if bytes[index..].starts_with(b"b\"") {
                    Some(index + 1)
                } else if bytes[index] == b'"' {
                    Some(index)
                } else {
                    None
                };
                if let Some(quote) = quote {
                    index = quote + 1;
                    while index < bytes.len() && bytes[index] != b'"' {
                        if bytes[index] == b'\\' {
                            index += 1;
                        }
                        index += 1;
                    }
                    index = (index + 1).min(bytes.len());
                    skip = true;
                } else {
                    index += 1;
                }
            }
        }

        if skip {
            for byte in &mut code[start..index] {
                if *byte != b'\n' && *byte != b'\r' {
                    *byte = b' ';
                }
            }
        }
    }

    String::from_utf8(code).unwrap()
}

fn contains_inline_test_attribute(source: &str) -> bool {
    let source = strip_comments_and_strings(source);
    let mut offset = 0;
    while let Some(hash) = source[offset..].find('#') {
        let after_hash = offset + hash + 1;
        let open = after_hash
            + source[after_hash..]
                .len()
                .saturating_sub(source[after_hash..].trim_start().len());
        if !source[open..].starts_with('[') {
            offset = after_hash;
            continue;
        }

        let start = open + 1;
        let Some(end) = source[start..].find(']') else {
            return false;
        };
        let attribute = source[start..start + end].trim();
        let name = attribute
            .split(|ch: char| ch == '(' || ch == '=' || ch.is_whitespace())
            .next()
            .unwrap_or("");
        if name.rsplit("::").next() == Some("test")
            || (matches!(name, "cfg" | "cfg_attr") && contains_test_cfg(attribute))
        {
            return true;
        }
        offset = start + end + 1;
    }
    false
}

#[test]
fn layers_library_never_depends_on_the_binary() {
    for file in src_files() {
        if file.file_name().is_some_and(|n| n == "main.rs") {
            continue;
        }
        let text = fs::read_to_string(&file).unwrap();
        assert!(!references_binary(&text), "{}", file.display());
    }
}

#[test]
fn tests_live_in_tests_dir_not_inline() {
    for file in src_files() {
        let text = fs::read_to_string(&file).unwrap();
        assert!(!contains_inline_test_attribute(&text), "{}", file.display());
    }
}

#[test]
fn binary_reference_check_matches_complete_identifiers() {
    assert!(references_binary("mod main;"));
    assert!(references_binary("crate::main()"));
    assert!(!references_binary("mod domain;"));
    assert!(!references_binary("mod maintenance;"));
    assert!(!references_binary("crate::maintenance::run()"));
    assert!(!references_binary("mod main_helper;"));
    assert!(!references_binary("modmain;"));
    assert!(!references_binary("crate::mainland::run()"));
}

#[test]
fn inline_test_check_detects_test_attributes_and_cfg_forms() {
    for source in [
        "#[test] fn works() {}",
        "#[cfg(test)] mod tests {}",
        "#[cfg(all(test))] mod tests {}",
        "#[cfg_attr(test, allow(dead_code))] fn helper() {}",
        "# [ cfg ( all ( test ) ) ] mod tests {}",
    ] {
        assert!(contains_inline_test_attribute(source), "{source}");
    }

    assert!(!contains_inline_test_attribute(
        "#[cfg(feature = \"test\")] fn feature() {}"
    ));
    assert!(!contains_inline_test_attribute(
        "#[cfg(feature = \"contest\")] fn feature() {}"
    ));
    assert!(!contains_inline_test_attribute(
        "const EXAMPLE: &str = \"#[test]\";"
    ));
    assert!(!contains_inline_test_attribute(
        r##"const EXAMPLE: &str = r#"#[test]"#;"##
    ));
    assert!(!contains_inline_test_attribute("// #[cfg(test)]"));
}
