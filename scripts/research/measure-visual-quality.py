#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""课题 E 跨产品图像级观感测量工具（ATAS X / TradingView / OpenMarket / KATANAview 同口径）。

用途：在可访问外部图片的机器上，对官方公开截图目录（不入库）计算预注册的图像级指标
（G_lum、S_primary、H_sal、D_edge、E_subband、FC、B_Ngo、Sym_Ngo、K_hue、R_bg），输出 JSON/Markdown。
用法：python3 scripts/research/measure-visual-quality.py --dir <screenshots_dir> [--out metrics.json]
"""
import argparse
import glob
import json
import os
import sys
import numpy as np
from PIL import Image
from scipy import ndimage


def rgb_to_lab(img_rgb: np.ndarray):
    mask = img_rgb > 0.04045
    lin = np.where(mask, ((img_rgb + 0.055) / 1.055) ** 2.4, img_rgb / 12.92)
    X = (lin[..., 0] * 0.4124564 + lin[..., 1] * 0.3575761 + lin[..., 2] * 0.1804375) / 0.95047
    Y = lin[..., 0] * 0.2126729 + lin[..., 1] * 0.7151522 + lin[..., 2] * 0.0721750
    Z = (lin[..., 0] * 0.0193339 + lin[..., 1] * 0.1191920 + lin[..., 2] * 0.9503041) / 1.08883
    eps, kappa = 0.008856, 903.3
    f = lambda t: np.where(t > eps, np.cbrt(t), (kappa * t + 16.0) / 116.0)
    fx, fy, fz = f(X), f(Y), f(Z)
    return 116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)


def gini(arr) -> float:
    x = np.sort(np.asarray(arr, dtype=np.float64).ravel())
    if x.size == 0 or np.sum(x) <= 0:
        return 0.0
    n = x.size
    return float((2.0 * np.sum(np.arange(1, n + 1) * x) / (n * np.sum(x))) - (n + 1.0) / n)


def spectral_residual_saliency(gray_small: np.ndarray) -> np.ndarray:
    fft = np.fft.fft2(gray_small)
    log_amp = np.log(np.abs(fft) + 1e-8)
    res = log_amp - ndimage.uniform_filter(log_amp, size=3)
    sal = np.abs(np.fft.ifft2(np.exp(res + 1j * np.angle(fft)))) ** 2
    sal = ndimage.gaussian_filter(sal, sigma=2.5)
    return (sal - sal.min()) / (sal.max() - sal.min() + 1e-12)


def haar_subband_entropy(gray: np.ndarray) -> float:
    def dwt2(img):
        h2, w2 = (img.shape[0] // 2) * 2, (img.shape[1] // 2) * 2
        img = img[:h2, :w2]
        L = (img[:, 0::2] + img[:, 1::2]) * 0.5
        H = (img[:, 0::2] - img[:, 1::2]) * 0.5
        return (L[0::2, :] + L[1::2, :]) * 0.5, [
            (L[0::2, :] - L[1::2, :]) * 0.5,
            (H[0::2, :] + H[1::2, :]) * 0.5,
            (H[0::2, :] - H[1::2, :]) * 0.5,
        ]

    ll1, s1 = dwt2(gray)
    _, s2 = dwt2(ll1)
    ents = []
    for sb in s1 + s2:
        hist, _ = np.histogram(sb, bins=64, range=(-0.5, 0.5))
        p = hist[hist > 0] / hist.sum()
        ents.append(float(-np.sum(p * np.log2(p))))
    return float(np.mean(ents))


def measure_image(path: str) -> dict:
    im = Image.open(path).convert("RGB")
    im_ds = im.resize((800, 475), Image.Resampling.BILINEAR)
    arr = np.asarray(im_ds, dtype=np.float32) / 255.0
    gray = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
    L, a, b = rgb_to_lab(arr)

    ph, pw = gray.shape[0] // 16, gray.shape[1] // 16
    G_lum = gini([float(np.std(gray[r * ph : (r + 1) * ph, c * pw : (c + 1) * pw])) for r in range(16) for c in range(16)])

    g_sal = np.asarray(im.resize((160, 95), Image.Resampling.BILINEAR).convert("L"), dtype=np.float32) / 255.0
    sal = spectral_residual_saliency(g_sal)
    sal_p = sal.ravel() / (sal.sum() + 1e-12)
    H_sal = float(-np.sum(sal_p[sal_p > 0] * np.log2(sal_p[sal_p > 0])) / np.log2(sal_p.size))

    gmag = np.hypot(ndimage.sobel(gray, axis=1), ndimage.sobel(gray, axis=0))
    D_edge = float(np.mean(gmag > 0.12))
    E_subband = haar_subband_entropy(gray)

    def lvar(ch):
        mu = ndimage.uniform_filter(ch, size=5)
        return np.maximum(0.0, ndimage.uniform_filter(ch * ch, size=5) - mu * mu)

    FC = float(np.mean(np.sqrt(lvar(L / 100.0) + lvar(a / 128.0) + lvar(b / 128.0) + lvar(gmag))))

    hist_l, edges_l = np.histogram(gray, bins=64, range=(0.0, 1.0))
    bg_l = 0.5 * (edges_l[np.argmax(hist_l)] + edges_l[np.argmax(hist_l) + 1])
    fg = (np.abs(gray - bg_l) > 0.045).astype(np.float32)
    R_bg = float(1.0 - np.mean(fg))
    hh, ww = fg.shape
    wL, wR = float(fg[:, : ww // 2].sum()), float(fg[:, ww // 2 :].sum())
    wT, wB = float(fg[: hh // 2, :].sum()), float(fg[hh // 2 :, :].sum())
    B_Ngo = float(1.0 - 0.5 * (abs(wL - wR) / max(wL, wR, 1.0) + abs(wT - wB) / max(wT, wB, 1.0)))
    Sym_Ngo = float(1.0 - np.mean(np.abs(fg[:, : ww // 2] - fg[:, ww - ww // 2 :][:, ::-1])))

    C_star = np.hypot(a, b)
    hi_c = C_star > 20.0
    if np.any(hi_c):
        hues = (np.degrees(np.arctan2(b[hi_c], a[hi_c])) + 360.0) % 360.0
        bins, _ = np.histogram(hues, bins=24, range=(0.0, 360.0))
        K_hue = int(np.sum(bins >= 0.0015 * (gray.shape[0] * gray.shape[1])))
    else:
        K_hue = 0

    return {
        "file": os.path.basename(path),
        "size": f"{im.size[0]}x{im.size[1]}",
        "G_lum": round(G_lum, 4),
        "H_sal": round(H_sal, 4),
        "D_edge": round(D_edge, 4),
        "E_subband": round(E_subband, 4),
        "FC": round(FC, 4),
        "B_Ngo": round(B_Ngo, 4),
        "Sym_Ngo": round(Sym_Ngo, 4),
        "K_hue": K_hue,
        "R_bg": round(R_bg, 4),
    }


def main():
    ap = argparse.ArgumentParser(description="Compute pre-registered visual quality metrics on UI screenshots.")
    ap.add_argument("--dir", required=True, help="Directory containing PNG/JPG/WEBP screenshots")
    ap.add_argument("--out", default="", help="Optional JSON output path")
    args = ap.parse_args()
    paths = sorted(
        p for ext in ("*.png", "*.jpg", "*.jpeg", "*.webp") for p in glob.glob(os.path.join(args.dir, ext))
    )
    if not paths:
        print(f"No screenshots found in {args.dir}", file=sys.stderr)
        sys.exit(1)
    rows = [measure_image(p) for p in paths]
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
    print(json.dumps(rows, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
