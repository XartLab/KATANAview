// engine.recorder-oracle —— 证明「相关性记录」是「全量记录」的忠实子集（CERE-352）。
//
// engine.golden.test.ts 的黄金快照此前把 ctx 的七个状态字段一律铺到每一条绘制调用上。
// Canvas2D 的样式是粘性的，所以一次 fillRect 的快照条目里会带着上一段文字绘制残留的
// font / textAlign / textBaseline——这些值与该次 fillRect 的视觉结果无关。
//
// CERE-352 要把粘性状态换成随调用携带的显式样式，届时这些残留值必然改变，四万行快照会整体变红，
// 而其中绝大多数差异与视觉无关。所以快照口径必须先收紧到「只记录与该操作相关的状态」
// （这也是 engine.render / engine.footprint / engine.drawing 三份 recorder 本来的做法）。
//
// 收紧口径要有证据，不能只靠说明。本文件在同一次运行内、用同一份确定性输入分别跑一遍
// 全量记录与相关性记录，逐条比对，证明收紧只丢弃了无关字段：
//   1. 两者的调用条数相同；
//   2. 逐条的 fn 与 args 完全相同——即绘制序列与几何参数一字不差；
//   3. 相关性记录里出现的每一个状态字段，其值与全量记录中同一条的同名字段相同——即没有任何
//      被保留的字段发生改变，收紧是纯粹的删减而非替换；
//   4. 默认场景下 relevant 条目的字段集是本文件的字面合同（fillRect 必须带 fillStyle 等），
//      不从 harness 的 RELEVANT_FIELDS 推导——否则「漏记 fillStyle」仍能过子集检查。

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
  type RecordedCall,
  type RecorderMode,
} from './testing/record-harness'

let stubs: DomStubs

beforeEach(() => {
  stubs = installDomStubs()
})

afterEach(() => {
  stubs.restore()
})

/** 用给定口径跑一遍场景，返回主画布的调用流水 */
function record(mode: RecorderMode, opts: EngineCtorOptions, bars = scenarioBars(), withFeed = false): RecordedCall[] {
  const { canvas, calls } = makeCanvas(900, 500, { mode })
  const engine = new OrderflowChartEngine({ barWidthDefault: 80, ...opts })
  engine.attach(canvas as unknown as HTMLCanvasElement)
  engine.setBars(bars, TICK)
  if (withFeed) {
    for (const b of bars) engine.pushBookSample(makeBook(b.close), b.time)
    engine.pushWalls([[bars[2].time, 100.04, 900]])
    engine.pushPrints(
      [
        { price: bars[3].levels[1].price, size: 900, side: 'buy' },
        { price: bars[3].levels[2].price, size: 700, side: 'sell' },
      ],
      bars[3].time,
    )
  }
  engine.setLast(100.025)
  engine.setVwap(100.02)
  pumpFrame()
  engine.detach()
  return calls
}

/**
 * relevant 模式的字段合同。字面量，不从 record-harness 导入。
 * 子集检查只扫已有 key，挡不住「该有的字段被丢掉」；本表才是那道门。
 */
const RELEVANT_KEYSET: Record<string, readonly string[]> = {
  fillRect: ['fn', 'args', 'fillStyle', 'globalAlpha'],
  strokeRect: ['fn', 'args', 'strokeStyle', 'lineWidth', 'lineJoin', 'lineCap', 'globalAlpha'],
  stroke: ['fn', 'args', 'strokeStyle', 'lineWidth', 'lineJoin', 'lineCap', 'globalAlpha'],
  fillText: ['fn', 'args', 'fillStyle', 'font', 'textAlign', 'textBaseline', 'globalAlpha'],
  drawImage: ['fn', 'args', 'globalAlpha'],
}

function expectRelevantKeyset(calls: RecordedCall[]) {
  const seen: Record<string, number> = { fillRect: 0, strokeRect: 0, stroke: 0, fillText: 0, drawImage: 0 }
  for (const c of calls) {
    const expected = RELEVANT_KEYSET[c.fn]
    if (!expected) continue
    seen[c.fn] += 1
    expect({ fn: c.fn, keys: Object.keys(c).sort() }).toEqual({ fn: c.fn, keys: [...expected].sort() })
  }
  expect(seen.fillRect).toBeGreaterThan(0)
  expect(seen.strokeRect).toBeGreaterThan(0)
  expect(seen.stroke).toBeGreaterThan(0)
  expect(seen.fillText).toBeGreaterThan(0)
  expect(seen.drawImage).toBeGreaterThan(0)
}

/** 相关性记录必须是全量记录的忠实子集 */
function expectFaithfulSubset(relevant: RecordedCall[], full: RecordedCall[]) {
  expect(relevant.length).toBe(full.length)
  expect(relevant.length).toBeGreaterThan(0)

  for (let i = 0; i < relevant.length; i++) {
    const r = relevant[i]
    const f = full[i]
    // 绘制序列与几何参数一字不差
    expect({ index: i, fn: r.fn, args: r.args }).toEqual({ index: i, fn: f.fn, args: f.args })
    // 保留下来的每个状态字段值不变——收紧是纯删减
    for (const key of Object.keys(r)) {
      if (key === 'fn' || key === 'args') continue
      expect({ index: i, fn: r.fn, key, value: r[key] }).toEqual({ index: i, fn: f.fn, key, value: f[key] })
    }
  }
}

describe('recorder 口径收紧的等价性证明', () => {
  for (const [name, opts] of GOLDEN_CASES) {
    it(`${name} —— 相关性记录是全量记录的忠实子集`, () => {
      expectFaithfulSubset(record('relevant', opts), record('full', opts))
    })
  }

  for (const [name, opts] of TRADES_CASES) {
    it(`${name} —— 相关性记录是全量记录的忠实子集`, () => {
      const bars = scenarioBarsWithTrades()
      expectFaithfulSubset(record('relevant', opts, bars), record('full', opts, bars))
    })
  }

  it('热图 2D 回退 + 挂单墙 + 大单气泡 —— 相关性记录是全量记录的忠实子集', () => {
    expectFaithfulSubset(record('relevant', {}, scenarioBars(), true), record('full', {}, scenarioBars(), true))
  })

  it('relevant 字段集是字面合同（漏记 fillStyle 必须红）', () => {
    // 默认场景覆盖 fillRect / strokeRect / stroke / fillText；热图回退才有 drawImage
    const def = record('relevant', {})
    const heat = record('relevant', {}, scenarioBars(), true)
    expectRelevantKeyset([...def, ...heat])
    expectFaithfulSubset(def, record('full', {}))
  })

  it('收紧确实丢弃了无关字段——否则本次收紧没有意义', () => {
    const relevant = record('relevant', {})
    const full = record('full', {})
    let dropped = 0
    for (let i = 0; i < relevant.length; i++) {
      dropped += Object.keys(full[i]).length - Object.keys(relevant[i]).length
    }
    // 默认场景下每条 fillRect 都残留着 font/textAlign/textBaseline/strokeStyle/lineWidth 等无关字段
    expect(dropped).toBeGreaterThan(0)
  })
})
