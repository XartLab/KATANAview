# SPDX-License-Identifier: AGPL-3.0-only
import unittest

import numpy as np

from worker import validate_bars, aligned_targets, summarise


class KiTInputTests(unittest.TestCase):
    def setUp(self):
        self.now = 1_800_000_000_000
        end = self.now // 60_000 * 60_000
        self.rows = [
            [end - (20 - i) * 60_000, 10, 12, 9, 11, 1, "1"] for i in range(20)
        ]

    def test_complete_bars_and_aligned_derived_targets(self):
        self.assertEqual(validate_bars(self.rows, 60_000, self.now, 20)[-1][4], 11)
        base = 1_800_000_000_000
        self.assertEqual(
            aligned_targets([base + i * 60_000 for i in range(1, 7)], 180_000), [2, 5]
        )

    def test_missing_duplicate_future_and_nonfinite_fail_closed(self):
        with self.assertRaises(ValueError):
            validate_bars(self.rows[:-1], 60_000, self.now, 20)
        with self.assertRaises(ValueError):
            validate_bars(self.rows[:-1] + [self.rows[-2]], 60_000, self.now, 20)
        with self.assertRaises(ValueError):
            validate_bars(self.rows, 60_000, self.now + 1_000_000, 20)
        bad = [row[:] for row in self.rows]
        bad[-1][4] = float("nan")
        with self.assertRaises(ValueError):
            validate_bars(bad, 60_000, self.now, 20)
        unfinished = [row[:] for row in self.rows]
        unfinished[-1][6] = "0"
        with self.assertRaises(ValueError):
            validate_bars(unfinished, 60_000, self.now, 20)

    def test_derived_forecast_uses_complete_future_bucket(self):
        hour = 3_600_000
        start = 24 * hour + hour
        close_times = [start + i * hour for i in range(1, 21)]
        paths = {
            key: np.full((2, 20), 10.0)
            for key in ("open", "high", "low", "close", "volume")
        }
        result = summarise(
            paths, close_times, hour, 12 * hour, "1h", "12h", start, start
        )
        self.assertEqual(result["status"], "insufficient_forecast_coverage")
        start = 24 * hour + 4 * hour
        close_times = [start + i * hour for i in range(1, 21)]
        result = summarise(
            paths, close_times, hour, 12 * hour, "1h", "12h", start, start
        )
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["targetStart"], 36 * hour)
        self.assertEqual(result["targetEnd"], 48 * hour)
        self.assertEqual(result["mode"], "derived")

    def test_forecast_exposes_real_sample_closes_at_each_future_time(self):
        minute = 60_000
        start = 1_800_000_000_000
        times = [start + i * minute for i in range(1, 4)]
        paths = {
            key: np.full((2, 3), 10.0)
            for key in ("open", "high", "low", "close", "volume")
        }
        paths["close"] = np.array([[10.0, 10.2, 10.4], [10.0, 9.8, 9.6]])
        paths["high"][:] = 11.0
        paths["low"][:] = 9.0
        result = summarise(paths, times, minute, minute, "1m", "1m", start, start)
        self.assertEqual(result["trajectory"]["times"], times)
        self.assertEqual(result["trajectory"]["paths"], paths["close"].tolist())


if __name__ == "__main__":
    unittest.main()
