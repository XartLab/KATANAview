"""Fail-closed validator for KATANAview visual evidence manifests."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE = ROOT / "migration" / "baseline"


def main() -> int:
    manifest = json.loads((BASELINE / "visual-baseline-manifest.json").read_text(encoding="utf-8"))
    matrix = json.loads((BASELINE / "panel-parity-matrix.json").read_text(encoding="utf-8"))
    behavior = json.loads((BASELINE / "behavior-parity-matrix.json").read_text(encoding="utf-8"))

    errors: list[str] = []
    crop = manifest["product_crop"]
    expected_crop = (1232, 742)
    if (crop["width"], crop["height"]) != expected_crop:
        errors.append(f"product crop geometry is {(crop['width'], crop['height'])}, expected {expected_crop}")
    if not (BASELINE / crop["path"].split("migration/baseline/")[-1]).exists():
        errors.append(f"missing product reference: {crop['path']}")

    for theme, reference in manifest["theme_references"].items():
        if reference["status"] != "captured":
            errors.append(f"theme {theme} reference is {reference['status']}")
        elif not (ROOT / reference["path"]).exists():
            errors.append(f"missing {theme} reference: {reference['path']}")

    if len(matrix["rows"]) != matrix["known_panel_count"]:
        errors.append("panel parity row count does not match known_panel_count")
    for row in matrix["rows"]:
        for field in ("owner", "task", "native_view_id", "fixture", "test_path", "visual_artifact"):
            if not row.get(field):
                errors.append(f"panel {row['type']} missing {field}")
        if row.get("evidence_status") != "passed":
            errors.append(f"panel {row['type']} evidence_status={row.get('evidence_status')}")

    for row in behavior["rows"]:
        if row.get("evidence_status") != "passed":
            errors.append(f"{row['fr']} evidence_status={row.get('evidence_status')}")

    if errors:
        print("VISUAL_EVIDENCE_FAIL")
        print("\n".join(f"- {error}" for error in errors))
        return 1
    print("VISUAL_EVIDENCE_PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
