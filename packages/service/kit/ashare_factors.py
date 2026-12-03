# SPDX-License-Identifier: AGPL-3.0-only
"""Rank KiT's 64 sampled daily paths using the published research formulas."""

import numpy as np


def _percentile(values):
    order = np.argsort(values, kind="stable")
    result = np.empty(len(values), dtype=np.float64)
    start = 0
    while start < len(order):
        end = start + 1
        while end < len(order) and values[order[end]] == values[order[start]]:
            end += 1
        result[order[start:end]] = (start + 1 + end) / (2 * len(order))
        start = end
    return result


def rank_paths(codes, paths):
    codes = list(codes)
    paths = np.asarray(paths, dtype=np.float64)
    if (
        not codes
        or any(not isinstance(code, str) or not code for code in codes)
        or len(set(codes)) != len(codes)
        or paths.shape != (len(codes), 64, 20)
        or not np.isfinite(paths).all()
    ):
        raise ValueError("invalid KiT A-share prediction cross-section")
    terminal = paths.sum(axis=2)
    ret = terminal.mean(axis=1)
    vol = paths.std(axis=2, ddof=1).mean(axis=1)
    scores = {
        "weekly_top10": ret,
        "risk_adjusted": ret / np.maximum(vol * np.sqrt(20), 1e-6),
        "downside": np.quantile(terminal, 0.05, axis=1),
        "balanced": _percentile(ret) - _percentile(vol),
    }
    return {
        name: [
            codes[i]
            for i in sorted(range(len(codes)), key=lambda i: (-score[i], codes[i]))
        ]
        for name, score in scores.items()
    }
