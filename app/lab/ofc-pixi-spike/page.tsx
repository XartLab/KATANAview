"use client";

// app/lab/ofc-pixi-spike —— PixiJS 渲染层的尖刺验证（CERE-350 线）。
//
// 目的只有一个：在写 DrawBackend 的 Pixi 适配层之前，先证明 Pixi 在多面板下确实比 Canvas2D 快。
// 打不过就不写适配层。
//
// 负载对齐 docs/rendering/draw-census.md 的 blocks-lod-dense：每帧 3252 个矩形、491 个 path 操作
// （这里按线段计）、53 个文字。这是引擎最坏姿态的真实调用量。
//
// 关键结构：**所有面板共用一个 Pixi renderer，一次提交**。这正是 panel-scaling.md 指出的、
// 当前 GpuBackend 缺失的东西——它是每面板一个后端、一次 surface、一次合成。
//
// 矩形用池化 Sprite（1x1 白纹理 + tint + scale）而不是 Graphics：Pixi 官方明确反对每帧
// clear() 重建 Graphics，那会触发 CPU 端重新三角化。Sprite 共享同一张纹理，天然合批。
// 文字用 BitmapText，字形来自共享图集，改字符串只是重排字形，不触发光栅化。

import { useEffect, useRef, useState } from "react";

type SpikeResult = {
  panels: number;
  rectsPerPanel: number;
  linesPerPanel: number;
  textsPerPanel: number;
  frames: number;
  /** 每帧 CPU 侧构建 + 渲染耗时（ms）分位数 */
  p50: number;
  p95: number;
  p99: number;
  fps: number;
  /** 实际生效的 Pixi 后端：webgpu 或 webgl */
  rendererType: string;
  /** 本帧提交的 draw call 数，来自 renderer 统计（拿不到时为 null） */
  drawCalls: number | null;
};

declare global {
  interface Window {
    __ofcPixiSpike?: {
      run(panels: number, frames: number, warmup: number): Promise<SpikeResult>;
    };
  }
}

// 与 blocks-lod-dense 对齐
const RECTS = 3252;
const LINES = 491;
const TEXTS = 53;

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export default function OfcPixiSpikePage() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;

    async function run(panels: number, frames: number, warmup: number): Promise<SpikeResult> {
      const PIXI = await import("pixi.js");

      const canvas = document.createElement("canvas");
      host!.replaceChildren(canvas);

      // 一个 renderer 服务全部面板——这是本尖刺要验证的核心结构
      const renderer = await PIXI.autoDetectRenderer({
        canvas,
        width: 1600,
        height: 900,
        preference: "webgpu",
        antialias: false,
        backgroundAlpha: 1,
        background: 0x0b0e13,
      });

      const stage = new PIXI.Container();
      // 绘制顺序即 z 序：调用序号写进 zIndex，由 Pixi 一次排序
      stage.sortableChildren = true;

      // 1x1 白纹理：所有矩形与线段共用它，tint 出颜色，天然合批
      const white = PIXI.Texture.WHITE;

      const font = "OfcSpikeFont";
      PIXI.BitmapFont.install({
        name: font,
        style: { fontFamily: "monospace", fontSize: 11, fill: 0xffffff },
        chars: [["0", "9"], ["a", "z"], ["A", "Z"], " .,:+-|%KM"],
      });

      type Panel = {
        rects: import("pixi.js").Sprite[];
        lines: import("pixi.js").Sprite[];
        texts: import("pixi.js").BitmapText[];
      };
      const built: Panel[] = [];
      let z = 0;
      for (let p = 0; p < panels; p += 1) {
        const rects: import("pixi.js").Sprite[] = [];
        const lines: import("pixi.js").Sprite[] = [];
        const texts: import("pixi.js").BitmapText[] = [];
        for (let i = 0; i < RECTS; i += 1) {
          const s = new PIXI.Sprite(white);
          s.zIndex = z++;
          stage.addChild(s);
          rects.push(s);
        }
        for (let i = 0; i < LINES; i += 1) {
          const s = new PIXI.Sprite(white);
          s.zIndex = z++;
          stage.addChild(s);
          lines.push(s);
        }
        for (let i = 0; i < TEXTS; i += 1) {
          const t = new PIXI.BitmapText({ text: "0", style: { fontFamily: font, fontSize: 11 } });
          t.zIndex = z++;
          stage.addChild(t);
          texts.push(t);
        }
        built.push({ rects, lines, texts });
      }

      const samples: number[] = [];
      let tick = 0;
      let warmupEndedAt = 0;

      await new Promise<void>((resolve) => {
        const step = () => {
          const t0 = performance.now();
          // 每帧全量重设几何与颜色——模拟行情变化导致的整屏重画
          const phase = tick;
          for (let p = 0; p < built.length; p += 1) {
            const panel = built[p]!;
            for (let i = 0; i < panel.rects.length; i += 1) {
              const s = panel.rects[i]!;
              s.x = (i * 7 + phase) % 1560;
              s.y = (i * 13) % 860;
              s.width = 6;
              s.height = 3;
              s.tint = i % 2 === 0 ? 0x26a69a : 0xef5350;
              s.alpha = 0.6;
            }
            for (let i = 0; i < panel.lines.length; i += 1) {
              const s = panel.lines[i]!;
              s.x = (i * 3 + phase) % 1560;
              s.y = (i * 17) % 860;
              s.width = 1;
              s.height = 24;
              s.tint = 0x9598a1;
            }
            for (let i = 0; i < panel.texts.length; i += 1) {
              const t = panel.texts[i]!;
              t.x = (i * 29) % 1560;
              t.y = (i * 31) % 860;
              t.text = `${(i * 7 + phase) % 1000}`;
            }
          }
          renderer.render(stage);
          const dt = performance.now() - t0;
          tick += 1;
          samples.push(dt);
          if (samples.length === warmup) warmupEndedAt = performance.now();
          if (samples.length >= frames + warmup) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });

      const elapsed = performance.now() - warmupEndedAt;
      const kept = samples.slice(warmup).sort((a, b) => a - b);
      const stats = (renderer as unknown as { _lastObjectRendered?: unknown; type?: number }).type;
      const result: SpikeResult = {
        panels,
        rectsPerPanel: RECTS,
        linesPerPanel: LINES,
        textsPerPanel: TEXTS,
        frames: kept.length,
        p50: quantile(kept, 0.5),
        p95: quantile(kept, 0.95),
        p99: quantile(kept, 0.99),
        fps: elapsed > 0 ? (kept.length / elapsed) * 1000 : 0,
        rendererType: String((renderer as unknown as { name?: string }).name ?? stats ?? "unknown"),
        drawCalls: null,
      };

      stage.destroy({ children: true });
      renderer.destroy();
      host!.replaceChildren();
      return result;
    }

    window.__ofcPixiSpike = { run };
    // effect 内同步 setState 会触发级联渲染；hook 已装好，状态推到微任务里翻转。
    queueMicrotask(() => {
      if (!disposed) setReady(true);
    });
    return () => {
      disposed = true;
      delete window.__ofcPixiSpike;
    };
  }, []);

  return (
    <main style={{ padding: 16, fontFamily: "ui-monospace, monospace" }}>
      <h1 style={{ fontSize: 14 }}>OFC PixiJS spike</h1>
      <p data-testid="spike-status">{ready ? "ready" : "booting"}</p>

      <div ref={hostRef} />
    </main>
  );
}
