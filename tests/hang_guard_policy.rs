//! Witness for #565: tests assert order and outcome, never a wall-clock bound. The only place
//! in `tests/` that may bound a wait is the shared hang guard in `common/hang.rs`.
use std::{fs, path::Path};

/// Spellings of a test-owned deadline, compared with all whitespace removed.
const REFUSED: &[&str] = &[
    "time::timeout",
    "time::Instant",
    "recv_timeout",
    "time::sleep(Duration::from_",
    "time::sleep(std::time::Duration::from_",
    "thread::sleep(Duration::from_",
    "thread::sleep(std::time::Duration::from_",
];

fn visit(directory: &Path, found: &mut Vec<String>) {
    for entry in fs::read_dir(directory).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            visit(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs")
            && !path.ends_with("common/hang.rs")
            && !path.ends_with("hang_guard_policy.rs")
        {
            let code: String = fs::read_to_string(&path)
                .unwrap()
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect();
            for spelling in REFUSED.iter().filter(|spelling| code.contains(**spelling)) {
                found.push(format!("{}: {spelling}", path.display()));
            }
        }
    }
}

#[test]
fn only_the_shared_hang_guard_bounds_a_wait_in_tests() {
    let mut found = Vec::new();
    visit(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("tests"),
        &mut found,
    );
    assert!(
        found.is_empty(),
        "use common::hang::guard for a hang, and assert order or outcome instead of time:\n{}",
        found.join("\n")
    );
}
