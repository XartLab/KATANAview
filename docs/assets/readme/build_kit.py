# SPDX-License-Identifier: AGPL-3.0-only
"""Builds the README image kit (banner, section plates, feature cards, install buttons, art strips).

Run from this directory:  python build_kit.py            (everything)
                          python build_kit.py banner     (one group: banner plates cards strips install)

GitHub strips CSS from README files, so typography lives inside these images. Rules that keep them readable on
a 360 px phone: every essential word is set large (>= 56 css px in a 1280 px plate, >= 25 px in a 640 px card),
small mono labels are decoration only, and the README keeps the same text in alt attributes.

Needs: python, playwright (chromium), Pillow, and the fonts Bahnschrift and Consolas (Windows). The images carry English
text only; the product screenshots keep the application's own (Chinese) interface text.
Rename the product by changing NAME / SHORT below and rebuilding.
The install buttons are built here but the README leaves them out until the repository publishes downloads.
"""
import json
import os
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

# ---- the one place that names the product -------------------------------------------------------------------
NAME = "KATANAview"
SHORT = "Kview"
PITCH = "Multi-panel trading analysis, in one workspace."
TAG = "DEVELOPER PREVIEW"
# --------------------------------------------------------------------------------------------------------------

HERE = Path(__file__).resolve().parent
ART = HERE / "art"
SHOTS = HERE / "shots"
TMP = Path(os.environ.get("TEMP", "D:/tmp")) / "kv-kit.html"
CROPS = Path(os.environ.get("TEMP", "D:/tmp")) / "kv-crops"

CSS = """
:root{--paper:#ecebe6;--paper2:#e1e0da;--ink:#17181b;--mid:#6b6e75;--line:#b7b8b3;--sig:#ff5a1f}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:var(--paper);width:max-content}
body{font-family:'Bahnschrift','Segoe UI',sans-serif;color:var(--ink);overflow:hidden;position:relative}
.cn{font-family:'Segoe UI','Bahnschrift',sans-serif}
.mono{font-family:Consolas,'Bahnschrift',monospace}
.abs{position:absolute}
.tk{position:absolute;width:16px;height:16px;border:2px solid var(--ink)}
.tr{top:8px;right:8px;border-left:0;border-bottom:0}
.br{bottom:8px;right:8px;border-left:0;border-top:0}
.dots{background-image:radial-gradient(circle,rgba(23,24,27,.28) 1px,transparent 1.2px);background-size:14px 14px}
"""


def page(w, h, body):
    return (f"<!doctype html><meta charset=utf-8><style>{CSS}</style>"
            f"<body style='width:{w}px;height:{h}px'>{body}</body>")


# ------------------------------------------------------------------ banner (2560 x 500 at 2x)
def banner(art_path):
    """Nihei-scale art, one clean plate: signal tag, name, one sentence."""
    body = f"""
<img src='{Path(art_path).as_uri()}' style='position:absolute;left:0;top:0;width:1280px;height:250px;object-fit:cover;object-position:center'>
<div class='abs' style='left:0;top:0;right:0;bottom:0;border:2px solid var(--ink)'></div>
<div class='abs' style='left:18px;top:18px;width:850px;height:214px;background:rgba(236,235,230,.88);border:2px solid var(--ink)'></div>
<div class='abs' style='left:38px;top:36px;width:10px;height:178px;background:var(--sig)'></div>
<div class='abs mono' style='left:68px;top:34px;font-size:22px;font-weight:700;letter-spacing:4px;color:var(--sig)'>{TAG}</div>
<div class='abs' style='left:66px;top:62px;font-family:Bahnschrift;font-weight:700;font-size:100px;line-height:104px;letter-spacing:-1px'>{NAME}</div>
<div class='abs' style='left:68px;top:172px;font-weight:600;font-size:35px;line-height:40px;color:#2b2d31'>{PITCH}</div>
<div class='tk tr' style='top:14px;right:14px'></div><div class='tk br' style='bottom:14px;right:14px'></div>
"""
    return page(1280, 250, body)


# ------------------------------------------------------------------ plates (1280 x 120)
SECTIONS = [
    ("highlights", "Highlights", "WHAT YOU GET"),
    ("quickstart", "Quick start", "RUN IT"),
    ("status", "Status", "WORKS · NEXT · LATER"),
]


def plate(n, title, desc, foot):
    body = f"""
<div class='abs' style='left:0;top:0;right:0;bottom:0;border-top:2px solid var(--ink);border-bottom:2px solid var(--ink)'></div>
<div class='abs mono' style='left:28px;top:14px;font-size:20px;letter-spacing:4px;color:var(--mid)'>SEC</div>
<div class='abs' style='left:26px;top:36px;font-family:Bahnschrift;font-weight:700;font-size:62px;line-height:62px;letter-spacing:1px'>{n}</div>
<div class='abs' style='left:26px;top:100px;width:84px;height:7px;background:var(--sig)'></div>
<div class='abs' style='left:140px;top:16px;bottom:16px;width:2px;background:var(--ink)'></div>
<div class='abs' style='left:168px;top:0;bottom:0;display:flex;align-items:center;font-weight:700;font-size:58px;letter-spacing:1px'>{title}</div>
<div class='abs mono' style='right:30px;top:14px;font-size:20px;letter-spacing:5px;color:var(--mid);text-align:right'>{desc}</div>
<div class='abs mono' style='right:30px;bottom:12px;font-size:18px;letter-spacing:3px;color:var(--mid)'>{foot}</div>
<div class='tk tr' style='top:44px;right:12px;width:10px;height:10px;border-color:var(--sig)'></div>
"""
    return page(1280, 120, body)


# ------------------------------------------------------------------ feature cards (640 wide, measured height)
def card(c):
    """Real screenshot crop on top, title and one line below. At ~360 px on a phone the line text stays about 14 px."""
    src = Image.open(SHOTS / c["shot"]).convert("RGB")
    x0, y0, x1, y1 = [round(v * src.width / 1280) for v in c["crop"]]
    CROPS.mkdir(parents=True, exist_ok=True)
    crop = CROPS / f"{c['key']}.jpg"
    src.crop((x0, y0, x1, y1)).save(crop, quality=90)
    body = f"""
<div id=root style='position:relative;width:640px;padding:14px 20px 22px 20px;border:2px solid var(--ink);background:var(--paper)'>
 <div class='mono' style='font-size:15px;letter-spacing:4px;color:var(--mid);display:flex;align-items:center;gap:12px'>
  <span>{c['n']} / {c['tag']}</span><span style='width:46px;height:5px;background:var(--sig)'></span></div>
 <div style='margin-top:10px;width:596px;height:370px;border:2px solid var(--ink);background:#0e0f11;overflow:hidden'>
  <img src='{crop.as_uri()}' style='width:100%;height:100%;object-fit:cover;object-position:left top;display:block'></div>
 <div style='font-weight:700;font-size:34px;letter-spacing:.5px;line-height:1.2;margin-top:14px'>{c['title']}</div>
 <div class='cn' style='margin-top:8px;min-height:75px;font-size:25px;line-height:1.5;color:#2b2d31'>{c['line']}</div>
</div>
"""
    return page(640, 100, body)


# ------------------------------------------------------------------ art strip
def strip(art_path, tag, h=190):
    pad = 18
    w = 1280
    iw = w - pad * 2
    body = f"""
<div class='abs dots' style='left:0;top:0;right:0;bottom:0'></div>
<div class='abs' style='left:0;top:0;right:0;bottom:0;border:2px solid var(--ink)'></div>
<div class='abs mono' style='left:{pad}px;top:9px;font-size:18px;letter-spacing:4px'>{tag}</div>
<div class='abs' style='left:{pad + 150}px;top:19px;width:46px;height:5px;background:var(--sig)'></div>
<div class='abs mono' style='right:{pad}px;top:9px;font-size:18px;letter-spacing:3px;color:var(--mid)'>{NAME} // {SHORT}</div>
<div class='abs' style='left:{pad}px;top:{pad + 18}px;width:{iw}px;height:{h}px;border:2px solid var(--ink);background:#0e0f11;overflow:hidden'>
 <img src='{Path(art_path).as_uri()}' style='width:100%;height:100%;object-fit:cover;object-position:center;display:block'></div>
"""
    return page(w, pad + 30 + h + pad, body), pad + 30 + h + pad


# ------------------------------------------------------------------ install buttons (kept out of README.md for now)
ARROW = '<path d="M24 6v26M12 22l12 12 12-12M8 42h32"/>'


def button(label, sub):
    body = f"""
<div id=root style='position:relative;width:640px;height:124px;border:2px solid var(--ink);background:var(--paper)'>
 <div class='abs' style='left:0;top:0;bottom:0;width:14px;background:var(--sig)'></div>
 <div class='abs' style='left:42px;top:28px;width:68px;height:68px;border:2px solid var(--ink);background:var(--paper2);display:flex;align-items:center;justify-content:center'>
  <svg width="44" height="44" viewBox="0 0 48 48" fill="none" stroke="#17181b" stroke-width="3" stroke-linejoin="miter" stroke-linecap="square">{ARROW}</svg></div>
 <div class='abs' style='left:132px;top:24px;font-weight:700;font-size:42px;line-height:48px;letter-spacing:.5px'>{label}</div>
 <div class='abs mono' style='left:134px;top:80px;font-size:24px;letter-spacing:2px;color:var(--mid)'>{sub}</div>
 <div class='tk tr'></div>
</div>
"""
    return page(640, 124, body)


BUTTONS = [
    ("windows", "Download for Windows", "INSTALLER · .EXE"),
    ("linux", "Download for Linux", "APPIMAGE"),
    ("web", "Web build", "WINDOWS ZIP · LINUX TAR.GZ"),
]


def shoot(pg, html, out, w, h, kind="png", q=90):
    pg.set_viewport_size({"width": w, "height": h})
    TMP.write_text(html, encoding="utf-8")
    pg.goto(TMP.as_uri())
    pg.wait_for_timeout(250)
    if "id=root" in html:  # measured height (flow layouts)
        h = int(pg.evaluate("document.getElementById('root').getBoundingClientRect().height") + 0.999)
        pg.set_viewport_size({"width": w, "height": h})
        pg.evaluate(f"document.body.style.height='{h}px'")
    clip = {"x": 0, "y": 0, "width": w, "height": h}
    if kind == "png":
        pg.screenshot(path=str(out), clip=clip)
    else:
        pg.screenshot(path=str(out), type="jpeg", quality=q, clip=clip)
    print(out.name, os.path.getsize(out) // 1024, "KB")


def main(groups):
    cfg = json.loads((HERE / "kit-content.json").read_text(encoding="utf-8"))
    want = lambda g: not groups or g in groups  # noqa: E731
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_context(device_scale_factor=2).new_page()
        if want("banner"):
            shoot(pg, banner(ART / "banner.jpg"), HERE / "banner.jpg", 1280, 250, "jpg", 92)
        if want("plates"):
            total = f"{len(SECTIONS):02d}"
            for i, (sid, title, desc) in enumerate(SECTIONS, 1):
                shoot(pg, plate(f"{i:02d}", title, desc, f"{NAME} · {i:02d}/{total}"), HERE / f"plate-{i:02d}-{sid}.png", 1280, 120)
        if want("cards"):
            for c in cfg["cards"]:
                shoot(pg, card(c), HERE / f"card-{c['n']}-{c['key']}.jpg", 640, 100, "jpg", 92)
        if want("strips"):
            for s in cfg["strips"]:
                html, h = strip(ART / s["file"], s["tag"], s.get("h", 190))
                shoot(pg, html, HERE / f"strip-{s['key']}.jpg", 1280, h, "jpg")
        if want("install"):
            shoot(pg, plate("DL", "Download", "WINDOWS · LINUX · WEB", f"{NAME} · INSTALL"), HERE / "plate-install.png", 1280, 120)
            for key, label, sub in BUTTONS:
                shoot(pg, button(label, sub), HERE / f"btn-{key}.png", 640, 124)
        b.close()


if __name__ == "__main__":
    main(set(sys.argv[1:]))
