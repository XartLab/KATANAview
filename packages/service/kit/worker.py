# SPDX-License-Identifier: AGPL-3.0-only
"""Private stdin/stdout worker for KiT; it never opens an account or a network socket."""

import contextlib
import json
import math
import os
import sys
import time
from pathlib import Path

SCALES = {
    "1m": 60_000,
    "5m": 300_000,
    "15m": 900_000,
    "1h": 3_600_000,
    "1d": 86_400_000,
}
DERIVED = {
    "1m": {"3m": 180_000},
    "1h": {"4h": 14_400_000, "12h": 43_200_000},
    "1d": {"3d": 259_200_000},
}


def validate_bars(rows, step_ms, now_ms, required):
    if len(rows) < required or len(rows) > 100_000:
        raise ValueError(f"need {required} closed bars, got {len(rows)}")
    result = []
    for row in rows:
        if len(row) != 7 or row[6] != "1":
            raise ValueError("unconfirmed or malformed bar")
        timestamp = int(row[0])
        o, high, low, close, volume = (float(v) for v in row[1:6])
        if timestamp % step_ms or not all(
            math.isfinite(v) for v in (o, high, low, close, volume)
        ):
            raise ValueError("misaligned timestamp or nonfinite price/volume")
        if (
            min(o, high, low, close) <= 0
            or volume < 0
            or high < max(o, low, close)
            or low > min(o, high, close)
        ):
            raise ValueError("invalid price/volume")
        if result and timestamp - result[-1][0] != step_ms:
            raise ValueError("duplicate or missing bar")
        result.append((timestamp, o, high, low, close, volume))
    end = result[-1][0] + step_ms
    if end > now_ms or now_ms - end > step_ms + 120_000:
        raise ValueError("last bar is future or stale")
    return result


def aligned_targets(close_times, target_ms):
    return [i for i, end in enumerate(close_times) if end % target_ms == 0]


def summarise(
    paths,
    close_times,
    native_ms,
    target_ms,
    native_scale,
    target_scale,
    input_end,
    generated,
):
    import numpy as np

    first_open = close_times[0] - native_ms
    candidates = [
        i
        for i in aligned_targets(close_times, target_ms)
        if close_times[i] - target_ms >= first_open
    ]
    if not candidates:
        return {
            "scale": target_scale,
            "nativeScale": native_scale,
            "status": "insufficient_forecast_coverage",
            "inputEnd": input_end,
            "forecastEnd": close_times[-1],
        }
    end_index = candidates[0]
    count = target_ms // native_ms
    start_index = end_index + 1 - count
    if (
        start_index < 0
        or close_times[end_index] - close_times[start_index] != (count - 1) * native_ms
    ):
        raise ValueError("incomplete forecast bucket")
    for name in ("open", "high", "low", "close", "volume"):
        if not np.isfinite(paths[name]).all():
            raise ValueError("model generated nonfinite paths")
    if (
        (paths["low"] <= 0).any()
        or (paths["volume"] < 0).any()
        or (paths["high"] < np.maximum(paths["open"], paths["close"])).any()
        or (paths["low"] > np.minimum(paths["open"], paths["close"])).any()
    ):
        raise ValueError("model generated invalid OHLCV")
    close = paths["close"][:, end_index]
    quantiles = np.quantile(close, [0.05, 0.5, 0.95])
    return {
        "scale": target_scale,
        "nativeScale": native_scale,
        "mode": "native" if target_scale == native_scale else "derived",
        "status": "ready",
        "inputEnd": input_end,
        "generatedAt": generated,
        "targetStart": close_times[end_index] - target_ms,
        "targetEnd": close_times[end_index],
        "trajectory": {"times": close_times, "paths": paths["close"].tolist()},
        "samples": int(len(close)),
        "close": {
            "q05": float(quantiles[0]),
            "q50": float(quantiles[1]),
            "q95": float(quantiles[2]),
        },
    }


def main():
    import pandas as pd
    import torch

    root = Path(os.environ["KATANA_KIT_HOME"]).resolve()
    sys.path.insert(0, str(root))
    from kit_v1.data.calendar import bars_per_day
    from kit_v1.data.normalize import load_stats
    from kit_v1.infer import (
        denormalize_paths,
        flow_sample,
        load_model_and_config,
        paths_to_ohlcv,
        prepare_inference_window,
    )

    checkpoint = root / "ckpt/step_market_284M/step_market_284M.pt"
    stats = load_stats(root / "ckpt/step_market_284M/stats.json")
    with contextlib.redirect_stdout(sys.stderr):
        model, cfg = load_model_and_config(str(checkpoint), "tiny", 0)
    if not torch.cuda.is_available():
        raise RuntimeError("KiT requires a CUDA GPU")
    model.to("cuda").eval()
    required = {
        scale: cfg.data.window_for(scale)[0]
        + math.ceil(
            12 * cfg.data.vol_ema_half_life_days * bars_per_day("crypto", scale)
        )
        + 8
        for scale in SCALES
    }
    print(json.dumps({"type": "ready", "required": required}), flush=True)
    for line in sys.stdin:
        request = None
        try:
            request = json.loads(line)
            symbol, scale = request["symbol"], request["scale"]
            if symbol not in ("BTC-USDT-SWAP", "ETH-USDT-SWAP") or scale not in SCALES:
                raise ValueError("unsupported instrument or native scale")
            lc, lh = cfg.data.window_for(scale)
            needed = required[scale]
            rows = validate_bars(
                request["bars"], SCALES[scale], int(time.time() * 1000), needed
            )
            df = pd.DataFrame(
                rows, columns=["ts", "open", "high", "low", "close", "volume"]
            )
            df["datetime"] = pd.to_datetime(df["ts"], unit="ms") + pd.Timedelta(
                milliseconds=SCALES[scale]
            )
            days = pd.date_range(
                df.datetime.iloc[0] - pd.Timedelta(days=2),
                df.datetime.iloc[-1] + pd.Timedelta(days=lh + 2),
                freq="D",
            ).to_numpy(dtype="datetime64[D]")
            win = prepare_inference_window(
                df,
                "crypto",
                scale,
                Lc=lc,
                Lh=lh,
                stats=stats,
                soft_clip_c=cfg.data.soft_clip_c,
                half_life_days=cfg.data.vol_ema_half_life_days,
                trading_days=days,
            )
            if win["n_pad"]:
                raise ValueError("padded context")
            close_times = [
                int(ts.value // 1_000_000) for ts in win["future_timestamps"]
            ]
            input_end = rows[-1][0] + SCALES[scale]
            if close_times[0] != input_end + SCALES[scale] or any(
                b - a != SCALES[scale] for a, b in zip(close_times, close_times[1:])
            ):
                raise ValueError("invalid forecast calendar")
            with contextlib.redirect_stdout(sys.stderr):
                raw = flow_sample(
                    model,
                    win["x_ctx"],
                    win["cond"],
                    Lh=lh,
                    steps=32,
                    solver="euler",
                    n_paths=16,
                    cfg_w=1.0,
                    hist_cfg_w=1.0,
                    generator=torch.Generator().manual_seed(0),
                    device=torch.device("cuda"),
                    chunk_size=16,
                    precision="bf16",
                )
                features = denormalize_paths(
                    raw, "crypto", scale, stats, c=cfg.data.soft_clip_c
                )[0]
                paths = paths_to_ohlcv(
                    features, win["prev_close"], win["prev_ema"], win["half_life_bars"]
                )
            generated = int(time.time() * 1000)
            frames = {scale: SCALES[scale], **DERIVED.get(scale, {})}
            results = [
                summarise(
                    paths,
                    close_times,
                    SCALES[scale],
                    duration,
                    scale,
                    frame,
                    input_end,
                    generated,
                )
                for frame, duration in frames.items()
            ]
            print(
                json.dumps(
                    {
                        "type": "result",
                        "id": request["id"],
                        "symbol": symbol,
                        "results": results,
                    },
                    allow_nan=False,
                ),
                flush=True,
            )
        except Exception as exc:
            print(
                json.dumps(
                    {
                        "type": "error",
                        "id": request.get("id") if isinstance(request, dict) else None,
                        "message": str(exc),
                    }
                ),
                flush=True,
            )


if __name__ == "__main__":
    main()
