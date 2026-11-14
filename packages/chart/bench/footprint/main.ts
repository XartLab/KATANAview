// SPDX-License-Identifier: AGPL-3.0-only
// 足迹画法基准（KatanaConsole #103）：量 Canvas2D 画足迹的主层每帧 CPU 时间。门槛照 KATANAview 的 Footprint 验收：
// 看得见 500 根 × 20 行、带字，p95 ≤ 8ms。500 根挤在一屏里每根只有 3 像素，真用的时候画成蜡烛（不到 candleWidth）；
// 这里强制画格子、写字，量的是最坏的开销。另外量几个真会出现的姿态。数据是随机生成的柱（不是行情），只用来量画法。
// 用法：vite build --config packages/chart/bench/footprint/vite.config.ts，打开 dist/index.html，点「开始」；
// 结果也挂在 window.footprintBench 上（Console 的 Agent 读）。

import { drawMain } from '../../src/render/main-layer'
import { FRAMES, HEIGHT, SCENARIOS, WARMUP, WIDTH, frameFor, type Scenario } from './frame'

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
// 量的是画图那一下的 CPU 时间，不靠屏幕刷新：页面在后台（看不见）时 requestAnimationFrame 会停，所以帧与帧之间用消息让一下。
const channel = new MessageChannel()
const nextFrame = () =>
  new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve()
    channel.port2.postMessage(0)
  })

type Result = { name: string; visible: string; text: boolean; cache: boolean; p50: number; p95: number; max: number }

async function measure(scenario: Scenario, canvas: HTMLCanvasElement): Promise<Result> {
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(WIDTH * dpr)
  canvas.height = Math.round(HEIGHT * dpr)
  canvas.style.width = `${WIDTH}px`
  canvas.style.height = `${HEIGHT}px`
  const ctx = canvas.getContext('2d')!
  const frame = frameFor(scenario, dpr)
  const times: number[] = []
  for (let index = 0; index < WARMUP + FRAMES; index++) {
    await nextFrame()
    frame.time.scrollBars(index % 2 ? 0.5 : -0.5)
    if (scenario.zoom) frame.price.stretch(index % 2 ? 1.01 : 1 / 1.01)
    const start = performance.now()
    drawMain(ctx, frame)
    const spent = performance.now() - start
    if (index >= WARMUP) times.push(spent)
  }
  const { from, to } = frame.time.visibleRange()
  times.sort((a, b) => a - b)
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    name: scenario.name,
    visible: `${to - from + 1} × ${scenario.rows}`,
    text: scenario.text,
    cache: scenario.cache,
    p50: round(quantile(times, 0.5)),
    p95: round(quantile(times, 0.95)),
    max: round(times[times.length - 1]),
  }
}

async function run() {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!
  const status = document.querySelector<HTMLParagraphElement>('#status')!
  const table = document.querySelector<HTMLTableSectionElement>('#results tbody')!
  table.textContent = ''
  const results: Result[] = []
  for (const scenario of SCENARIOS) {
    status.textContent = `在量：${scenario.name}`
    const result = await measure(scenario, canvas)
    results.push(result)
    const row = table.insertRow()
    for (const cell of [
      result.name,
      result.visible,
      result.text ? '是' : '否',
      result.cache ? '是' : '否',
      `${result.p50}ms`,
      `${result.p95}ms`,
      `${result.max}ms`,
    ])
      row.insertCell().textContent = cell
  }
  const report = {
    at: new Date().toISOString(),
    userAgent: navigator.userAgent,
    dpr: window.devicePixelRatio,
    size: [WIDTH, HEIGHT],
    results,
  }
  document.querySelector('#json')!.textContent = JSON.stringify(report, null, 2)
  status.textContent = '量完了。'
  return report
}

document.querySelector('#env')!.textContent = `${navigator.userAgent} · 设备像素比 ${window.devicePixelRatio}`
document.querySelector('#run')!.addEventListener('click', () => {
  void run()
})
Object.assign(window, { footprintBench: run })
