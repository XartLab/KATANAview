# SPDX-License-Identifier: AGPL-3.0-only
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from ashare_history_input import load_history


class HistoryInputTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.codes = [f"{600000 + i}.SH" for i in range(100)]
        self.forecasts = []
        for anchor, future in [("20260304", "2026-03-05"), ("20260311", "2026-03-12")]:
            path = self.root / f"1d_{anchor}_k64_s16.npz"
            np.savez_compressed(
                path,
                inst=self.codes,
                pred_bar_ret=np.zeros((100, 64, 20)),
                fut_ts=np.array(
                    [
                        [
                            np.datetime64(future) + np.timedelta64(i, "D")
                            for i in range(20)
                        ]
                    ]
                    * 100
                ),
            )
            self.forecasts.append(path)
        securities = []
        for inst in self.codes:
            code = inst[:6]
            bars = [
                {
                    "date": day,
                    "open": "10",
                    "high": "11",
                    "low": "9",
                    "close": "10.5",
                    "volume": 1000,
                }
                for day in ("2026-03-04", "2026-03-05", "2026-03-11", "2026-03-12")
            ]
            securities.append(
                {
                    "inst": inst,
                    "code": code,
                    "rawKline": {
                        "ok": True,
                        "complete": True,
                        "adjust": "none",
                        "code": code,
                        "count": len(bars),
                        "items": bars,
                    },
                    "rawXdxr": {
                        "ok": True,
                        "complete": True,
                        "code": code,
                        "count": 0,
                        "items": [],
                    },
                }
            )
        self.evidence = {
            "schema": "kit-history-raw-evidence.v1",
            "failures": [],
            "securities": securities,
        }
        self.path = self.root / "evidence.json"
        (self.root / "infer_meta.json").write_text(
            json.dumps(
                {
                    "market": "ashare",
                    "k_paths": 64,
                    "steps": 16,
                    "ckpt_name": "test.pt",
                    "train_end": "2026-03-09",
                    "val_start": "2026-03-10",
                }
            ),
            encoding="utf-8",
        )
        self.save()

    def tearDown(self):
        self.tmp.cleanup()

    def save(self):
        self.path.write_text(json.dumps(self.evidence), encoding="utf-8")

    def test_real_price_and_model_ranking_remain_distinct(self):
        value = load_history(self.forecasts, self.path)
        self.assertEqual(value["universe"], 100)
        self.assertEqual(value["model"]["trainEnd"], "2026-03-09")
        self.assertEqual(
            [a["anchor"] for a in value["anchors"]], ["2026-03-04", "2026-03-11"]
        )
        self.assertEqual(value["anchors"][0]["executionDate"], "2026-03-05")
        self.assertEqual(value["anchors"][0]["bars"][self.codes[0]]["open"], 10.0)
        self.assertEqual(value["anchors"][0]["rankings"]["weekly_top10"], self.codes)
        self.assertEqual(value["excludedActions"], [])

    def test_missing_bar_and_incomplete_evidence_are_rejected(self):
        self.evidence["securities"][0]["rawKline"]["items"].pop(1)
        self.save()
        with self.assertRaises(ValueError):
            load_history(self.forecasts, self.path)
        self.evidence["securities"][0]["rawKline"]["complete"] = False
        self.save()
        with self.assertRaises(ValueError):
            load_history(self.forecasts, self.path)

    def test_action_bearing_instrument_is_excluded_and_reported(self):
        self.evidence["securities"][1]["rawXdxr"]["items"].append(
            {"date": 20260310, "category": "GubenBianhua", "degraded": False}
        )
        self.evidence["securities"][1]["rawXdxr"]["count"] = 1
        self.save()
        value = load_history(self.forecasts, self.path)
        self.assertEqual(value["excludedActions"], [self.codes[1]])


if __name__ == "__main__":
    unittest.main()
