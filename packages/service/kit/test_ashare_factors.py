# SPDX-License-Identifier: AGPL-3.0-only
import unittest

import numpy as np

from ashare_factors import rank_paths


class AshareFactorTests(unittest.TestCase):
    def test_scores_follow_disclosed_path_formulas(self):
        codes = ["B.SZ", "A.SH", "C.SH"]
        paths = np.zeros((3, 64, 20), dtype=np.float64)
        paths[0, :, :] = 0.001
        paths[1, :, :] = 0.002
        paths[2, :, :] = 0.003
        paths[2, :, ::2] = -0.002
        ranked = rank_paths(codes, paths)
        self.assertEqual(ranked["weekly_top10"], ["A.SH", "B.SZ", "C.SH"])
        self.assertEqual(ranked["downside"], ["A.SH", "B.SZ", "C.SH"])
        self.assertEqual(ranked["risk_adjusted"], ["A.SH", "B.SZ", "C.SH"])
        self.assertEqual(ranked["balanced"], ["A.SH", "B.SZ", "C.SH"])

    def test_equal_scores_use_code_order(self):
        codes = [f"{i:06d}.SZ" for i in reversed(range(32))]
        ranked = rank_paths(codes, np.zeros((32, 64, 20)))["weekly_top10"]
        self.assertEqual(ranked, sorted(codes))

    def test_rejects_incomplete_or_nonfinite_input(self):
        with self.assertRaises(ValueError):
            rank_paths(["A.SH", "A.SH"], np.zeros((2, 64, 20)))
        with self.assertRaises(ValueError):
            rank_paths(["A.SH"], np.zeros((1, 63, 20)))
        bad = np.zeros((1, 64, 20))
        bad[0, 0, 0] = np.nan
        with self.assertRaises(ValueError):
            rank_paths(["A.SH"], bad)


if __name__ == "__main__":
    unittest.main()
