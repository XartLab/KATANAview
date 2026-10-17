// SPDX-License-Identifier: AGPL-3.0-only
import { HeatGrid, type HeatStop } from '../../src'
import type { HeatmapScene } from '../../src/gpu'

// 热力图 GPU 层测试台的画面：一组已知的挂单量。不是行情，是给颜色映射用的「已知输入」
// （#32 的验收：固定的几档挂单量算出的颜色等于预期）。测试台与测试都引它，这里不碰 DOM。

/** ATAS Web 第 1 套色板（应用里的默认色板，见 KatanaConsole 的 panels/heatmap/palettes.ts）。 */
export const STOPS: HeatStop[] = [
  [0, '#18272e'],
  [0.2, '#0d5373'],
  [0.39, '#037fb7'],
  [0.5, '#48a9d5'],
  [0.61, '#d4e3d8'],
  [0.69, '#f5f57c'],
  [0.8, '#ffe100'],
  [0.88, '#ff8a00'],
  [0.93, '#f73400'],
  [0.99, '#a30700'],
  [1, '#a30700'],
]
export const BACKGROUND = '#141311'
export const LINE = '#00ffff'

/**
 * 1 秒一列，写 0–29 列（0–30 秒）；档 100 挂 100（到上限，最热端）、档 101 挂 50（色板 37.5% 处）、档 99 挂 10（低于下限，画底色）。
 * 画面看 [0, 40] 秒、档 [95.5, 105.5)：每档 30 像素，每秒 10 像素；30 秒以后没写过，露出底色。
 * 一个气泡：20 秒、档 103、半径 20 像素，卖出占一半（上半红、下半绿）。
 * 线（青色，跟买卖色分得开）：一条实线横穿气泡中心（档 103，x 150–250），气泡该盖住它；一条虚线在档 98、x 300–400，画 7 空 5。
 */
const grid = new HeatGrid(1_000, 4)
for (let column = 0; column < 30; column += 1)
  grid.write(
    column,
    [
      [100, 100],
      [101, 50],
      [99, 10],
    ],
    99,
    101,
    100,
  )

export const SCENE: HeatmapScene = {
  width: 400,
  height: 300,
  left: 0,
  right: 40_000,
  bottom: 95.5,
  top: 105.5,
  lower: 20,
  upper: 100,
  grids: [grid],
  extend: null,
  rects: [
    { x: 150, y: 225 - 2, width: 100, height: 4, color: LINE, alpha: 1 },
    { x: 300, y: 75 - 2, width: 100, height: 4, color: LINE, alpha: 1, dash: [7, 5] },
  ],
  bubbles: [{ time: 20_000, level: 103, radius: 20, sell: 0.5 }],
  background: BACKGROUND,
  buy: '#2fbf71',
  sell: '#e5484d',
}
