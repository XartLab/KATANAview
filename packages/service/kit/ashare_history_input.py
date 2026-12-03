# SPDX-License-Identifier: AGPL-3.0-only
"""Validate local KiT paths and TDX raw bars for a post-hoc historical study."""

import json
import math
import re
from datetime import date
from pathlib import Path

import numpy as np

from ashare_factors import rank_paths


def _bar(row):
    try:
        prices = {name: float(row[name]) for name in ("open", "high", "low", "close")}
        volume = int(row["volume"])
    except (KeyError, ValueError, TypeError, OverflowError) as error:
        raise ValueError("invalid TDX bar") from error
    if (
        not all(math.isfinite(value) and value > 0 for value in prices.values())
        or volume <= 0
        or prices["high"] < max(prices["open"], prices["low"], prices["close"])
        or prices["low"] > min(prices["open"], prices["high"], prices["close"])
    ):
        raise ValueError("invalid TDX OHLCV")
    return {**prices, "volume": volume}


def load_history(forecasts, evidence_path):
    metadata = json.loads(
        (Path(evidence_path).parent / "infer_meta.json").read_text(encoding="utf-8")
    )
    if (
        metadata.get("market") != "ashare"
        or metadata.get("k_paths") != 64
        or metadata.get("steps") != 16
    ):
        raise ValueError("invalid KiT inference metadata")
    checkpoint = metadata.get("ckpt_name")
    if (
        not isinstance(checkpoint, str)
        or not checkpoint
        or Path(checkpoint).name != checkpoint
    ):
        raise ValueError("invalid checkpoint metadata")
    train_end = date.fromisoformat(metadata["train_end"]).isoformat()
    val_start = date.fromisoformat(metadata["val_start"]).isoformat()
    evidence = json.loads(Path(evidence_path).read_text(encoding="utf-8"))
    if (
        evidence.get("schema") != "kit-history-raw-evidence.v1"
        or evidence.get("failures") != []
    ):
        raise ValueError("incomplete TDX evidence")
    securities = evidence.get("securities")
    if not isinstance(securities, list) or len(securities) != 100:
        raise ValueError("expected exactly 100 TDX securities")
    sources = {}
    for item in securities:
        inst, code = item["inst"], item["code"]
        if (
            not re.fullmatch(r"\d{6}\.(SH|SZ)", inst)
            or code != inst[:6]
            or inst in sources
        ):
            raise ValueError("invalid or duplicate TDX instrument")
        bars, events = item["rawKline"], item["rawXdxr"]
        if (
            not bars.get("ok")
            or not bars.get("complete")
            or bars.get("adjust") != "none"
            or not events.get("ok")
            or not events.get("complete")
            or bars.get("partial") is True
            or events.get("partial") is True
            or bars.get("code") != code
            or events.get("code") != code
            or bars.get("count") != len(bars.get("items", []))
            or events.get("count") != len(events.get("items", []))
        ):
            raise ValueError(f"incomplete TDX response for {inst}")
        rows = bars["items"]
        by_day = {row["date"]: row for row in rows}
        if len(by_day) != len(rows):
            raise ValueError(f"duplicate TDX date for {inst}")
        sources[inst] = (by_day, events["items"])

    anchors = []
    for path in forecasts:
        path = Path(path)
        match = re.fullmatch(r"1d_(\d{8})_k64_s16\.npz", path.name)
        if not match:
            raise ValueError("invalid KiT forecast filename")
        stamp = match.group(1)
        anchor = date(int(stamp[:4]), int(stamp[4:6]), int(stamp[6:])).isoformat()
        with np.load(path, allow_pickle=False) as forecast:
            codes = [str(code) for code in forecast["inst"]]
            paths = forecast["pred_bar_ret"]
            future = forecast["fut_ts"].astype("datetime64[D]")
            if (
                len(codes) != 100
                or set(codes) != set(sources)
                or future.shape != (100, 20)
                or np.isnat(future).any()
                or not np.all(future == future[0])
                or np.any(np.diff(future[0]).astype(int) <= 0)
            ):
                raise ValueError("incomplete KiT forecast universe or dates")
            execution = str(future[0, 0])
            if execution <= anchor:
                raise ValueError("forecast is not after anchor")
            rankings = rank_paths(codes, paths)
        converted = {}
        for code in codes:
            rows = sources[code][0]
            if anchor not in rows or execution not in rows:
                raise ValueError(f"missing TDX bar: {code}")
            next_days = sorted(day for day in rows if day > anchor)
            if not next_days or next_days[0] != execution:
                raise ValueError(f"forecast and TDX calendar differ: {code}")
            previous, current = _bar(rows[anchor]), _bar(rows[execution])
            converted[code] = {"prevClose": previous["close"], **current}
        anchors.append(
            {
                "anchor": anchor,
                "executionDate": execution,
                "rankings": rankings,
                "bars": converted,
            }
        )
    if len(anchors) < 2 or any(
        a["anchor"] >= b["anchor"] for a, b in zip(anchors, anchors[1:])
    ):
        raise ValueError("need ordered, distinct forecast anchors")
    start = int(anchors[0]["executionDate"].replace("-", ""))
    end = int(anchors[-1]["executionDate"].replace("-", ""))
    excluded = []
    for code, (_, events) in sources.items():
        for event in events:
            if event.get("degraded") is not False or not isinstance(
                event.get("date"), int
            ):
                raise ValueError(f"invalid corporate-action event: {code}")
            if start <= event["date"] <= end:
                excluded.append(code)
                break
    return {
        "universe": len(sources),
        "model": {
            "checkpoint": checkpoint,
            "trainEnd": train_end,
            "valStart": val_start,
        },
        "excludedActions": sorted(excluded),
        "anchors": anchors,
    }


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evidence", required=True)
    parser.add_argument("forecasts", nargs="+")
    args = parser.parse_args()
    print(json.dumps(load_history(args.forecasts, args.evidence), ensure_ascii=False))
