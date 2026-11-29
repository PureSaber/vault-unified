from __future__ import annotations

from datetime import date
from pathlib import Path
import re
import tomllib

import pytest

ROOT = Path(__file__).resolve().parents[1]


def test_rustsec_register_matches_reviewed_dependencies_and_unfiltered_ci_audit():
    text = (ROOT / "docs" / "rustsec-risk-register.md").read_text(encoding="utf-8")
    expected = {
        "RUSTSEC-2024-0370": ("proc-macro-error", "1.0.4"),
        "RUSTSEC-2024-0429": ("glib", "0.18.5"),
        "RUSTSEC-2026-0370": ("zvariant", "5.15.0"),
        "RUSTSEC-2026-0371": ("zbus_names", "4.3.4"),
        "RUSTSEC-2026-0372": ("zvariant_derive", "5.15.0"),
        "RUSTSEC-2026-0386": ("tokio", "1.53.1"),
        "RUSTSEC-2026-0486": ("rustix", "1.1.5"),
        "RUSTSEC-2026-0543": ("chrono", "0.4.45"),
    }
    rows = re.findall(r"^\| \[(RUSTSEC-\d{4}-\d{4})\]\([^)]+\) \| `([^` ]+) ([^`]+)` \|", text, re.MULTILINE)
    assert len(rows) == len(expected)
    assert {advisory: (name, version) for advisory, name, version in rows} == expected
    assert set(re.findall(r"RUSTSEC-\d{4}-\d{4}", text)) == set(expected)
    lock = tomllib.loads((ROOT / "apps/desktop/src-tauri/Cargo.lock").read_text(encoding="utf-8"))
    packages = {(item["name"], item["version"]) for item in lock["package"]}
    assert set(expected.values()) <= packages
    assert ("async-executor", "1.14.0") in packages
    assert "`async-executor 1.14.0`" in text
    reviewed = date.fromisoformat(re.search(r"Last reviewed: (\d{4}-\d{2}-\d{2})", text)[1])
    deadlines = [date.fromisoformat(value) for value in re.findall(r"review by (\d{4}-\d{2}-\d{2})", text)]
    assert len(deadlines) == len(expected) + 1
    assert reviewed <= date.today() and all(reviewed < deadline for deadline in deadlines)
    workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    audit_job = workflow.split("  rustsec:\n", 1)[1].split("  rustsec-review:\n", 1)[0]
    assert "audit --url https://github.com/RustSec/advisory-db.git --file apps/desktop/src-tauri/Cargo.lock" in audit_job
    assert "--ignore" not in audit_job
    assert "continue-on-error" not in audit_job


@pytest.mark.rustsec_review
def test_rustsec_review_deadlines_remain_current():
    text = (ROOT / "docs/rustsec-risk-register.md").read_text(encoding="utf-8")
    deadlines = [date.fromisoformat(value) for value in re.findall(r"review by (\d{4}-\d{2}-\d{2})", text)]
    assert deadlines and all(date.today() <= deadline for deadline in deadlines), "RustSec maintenance review is due; rerun the audit and review the register"
