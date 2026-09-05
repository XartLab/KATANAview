// engine.golden.test.ts —— 绘制调用流水的「黄金快照」回归（CERE-327 prefactor 的零视觉变化证据）。
//
// 用记录型 Canvas2D 替身把 draw() 的每一次 fillRect/strokeRect/fillText/stroke/... 连同调用时刻
// **与该操作相关的**样式状态全部录下来，按场景做 vitest 快照。重构前生成快照，重构后必须逐条相等——
// 这比像素 diff 更严格：任何顺序、坐标、颜色、字号的改动都会让快照失败。
//
// 「相关的」是 CERE-352 收紧后的口径：fillRect 记 fillStyle/globalAlpha，fillText 记
// fillStyle/font/textAlign/textBaseline/globalAlpha，依此类推；不再把与该操作无关的残留状态
// （例如一次 fillRect 发生时 ctx 上还留着的上一段文字的 font）铺进条目。收紧的理由与等价性证据见
// testing/record-harness.ts 的模块注释与 engine.recorder-oracle.test.ts。
//
// 录制装置与场景矩阵都在 testing/record-harness.ts，与 engine.recorder-oracle.test.ts 及
// bench/draw-census.test.ts 共用同一份实现。
//
// 更新快照（只在有意改变视觉时）：`npx vitest run src/engine.golden.test.ts -u`

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OrderflowChartEngine } from './engine'
import {
  GOLDEN_CASES,
  TRADES_CASES,
  TICK,
  installDomStubs,
  makeBook,
  makeCanvas,
  pumpFrame,
  scenarioBars,
  scenarioBarsWithTrades,
  type DomStubs,
  type EngineCtorOptions,
} from './testing/record-harness'

let stubs: DomStubs

beforeEach(() => {
  stubs = installDomStubs()
})

afterEach(() => {
  stubs.restore()
})

// 快照把数值参数取到 3 位小数，吸收浮点尾数噪声——与 CERE-352 收敛前的口径一致
const SNAPSHOT_RECORDER = { roundArgsTo: 3 } as const

function mount(opts?: EngineCtorOptions, size: [number, number] = [900, 500]) {
  const made = makeCanvas(size[0], size[1], SNAPSHOT_RECORDER)
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(made.canvas as unknown as HTMLCanvasElement)
  return { engine, ...made }
}

describe('draw() 调用流水黄金快照', () => {
  for (const [name, opts] of GOLDEN_CASES) {
    it(name, () => {
      const { engine, calls } = mount(opts)
      engine.setBars(scenarioBars(), TICK)
      engine.setLast(100.025)
      engine.setVwap(100.02)
      pumpFrame()
      expect(calls).toMatchSnapshot()
      engine.detach()
    })
  }

  for (const [name, opts] of TRADES_CASES) {
    it(name, () => {
      const { engine, calls } = mount(opts)
      engine.setBars(scenarioBarsWithTrades(), TICK)
      engine.setLast(100.025)
      engine.setVwap(100.02)
      pumpFrame()
      expect(calls).toMatchSnapshot()
      engine.detach()
    })
  }

  it('热图 2D 回退 + 挂单墙 + 大单气泡', () => {
    const { engine, calls } = mount()
    const bars = scenarioBars()
    engine.setBars(bars, TICK)
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.pushWalls([[bars[2].time, 100.04, 900]])
    engine.pushPrints(
      [
        { price: bars[3].levels[1].price, size: 900, side: 'buy' },
        { price: bars[3].levels[2].price, size: 700, side: 'sell' },
      ],
      bars[3].time,
    )
    engine.setLast(100.025)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    expect(stubs.offscreen.map((c) => c.length)).toMatchSnapshot()
    engine.detach()
  })

  it('主图悬停 POC 行 tooltip + 十字光标', () => {
    const { engine, calls, listeners } = mount({ showNakedPoc: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    // 最后一根 bar 的 POC 行（100.02）中心：x = 836 − 40，y 由第一帧的金框 strokeRect 取
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 796, clientY: 200 } as unknown as Event)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  it('子面板悬停（delta 面板）', () => {
    const { engine, calls, listeners } = mount({ showDeltaPane: true, showCvdPane: true })
    engine.setBars(scenarioBars(), TICK)
    engine.setLast(100.025)
    pumpFrame()
    calls.length = 0
    listeners.get('pointermove')!({ pointerId: 1, pointerType: 'mouse', clientX: 700, clientY: 300 } as unknown as Event)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })

  it('空数据', () => {
    const { engine, calls } = mount()
    engine.setLast(100)
    pumpFrame()
    expect(calls).toMatchSnapshot()
    engine.detach()
  })
})
