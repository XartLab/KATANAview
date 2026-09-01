from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

from registry import Registry, evaluate_expression, evaluate_factor_metrics


class RegistryContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.frame = pd.DataFrame(
            {
                "Open": [100, 101, 102, 103, 104, 105],
                "High": [101, 102, 103, 104, 105, 106],
                "Low": [99, 100, 101, 102, 103, 104],
                "Close": [100, 101, 102, 103, 104, 105],
                "Volume": [1000] * 6,
            },
            index=pd.date_range("2024-01-01", periods=6),
        )

    def test_expression_whitelist_rejects_python_execution(self) -> None:
        with self.assertRaises(ValueError):
            evaluate_expression("__import__('os')", self.frame, {})

    def test_builtin_strategy_returns_aligned_signal_series_and_snapshot(self) -> None:
        registry = Registry()
        entries, exits, snapshot = registry.evaluate_strategy(
            "ma_cross", self.frame, {"fast_window": 2, "slow_window": 3}
        )
        self.assertEqual(entries.index.tolist(), self.frame.index.tolist())
        self.assertEqual(exits.index.tolist(), self.frame.index.tolist())
        self.assertEqual(snapshot["strategy"]["id"], "ma_cross")
        self.assertEqual(snapshot["strategy"]["version"], 1)

    def test_factor_metrics_report_coverage_and_forward_ic(self) -> None:
        registry = Registry()
        factor = registry.get("factor", "sma_fast")
        metrics = evaluate_factor_metrics(factor, self.frame, {"window": 2})
        self.assertEqual(metrics["factor_id"], "sma_fast")
        self.assertEqual(metrics["sample_count"], 6)
        self.assertEqual(metrics["valid_count"], 6)
        self.assertEqual(metrics["coverage"], 1.0)
        self.assertIsNotNone(metrics["forward_ic"])

    def test_factor_schema_rejects_non_series_output(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "registry.json"
            path.write_text(json.dumps({"factors": [], "strategies": []}), encoding="utf-8")
            registry = Registry(path)
            with self.assertRaisesRegex(ValueError, "output must declare"):
                registry.upsert(
                    "factor",
                    {
                        "id": "bad_factor",
                        "name": "Bad",
                        "category": "test",
                        "expression": "sma(close, window)",
                        "inputs": ["close"],
                        "params": [{"name": "window", "type": "int", "default": 5}],
                        "output": {"kind": "table", "dtype": "object", "semantic": "bad"},
                        "status": "draft",
                        "provenance": "user",
                    },
                )

    def test_upsert_increments_version_without_destroying_created_at(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "registry.json"
            path.write_text(json.dumps({"factors": [], "strategies": []}), encoding="utf-8")
            registry = Registry(path)
            payload = {
                "id": "test_factor",
                "name": "Test Factor",
                "category": "test",
                "expression": "sma(close, window)",
                "inputs": ["close"],
                "params": [{"name": "window", "type": "int", "default": 5}],
                "direction": "neutral",
                "normalization": "none",
                "status": "draft",
                "provenance": "user",
            }
            first = registry.upsert("factor", payload)
            second = registry.upsert("factor", {**payload, "name": "Test Factor v2"})
            self.assertEqual(first["version"], 1)
            self.assertEqual(second["version"], 2)
            self.assertEqual(second["created_at"], first["created_at"])

if __name__ == "__main__":
    unittest.main()
