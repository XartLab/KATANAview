// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  applyAlertAction,
  recordAlerts,
  type AlertBook,
  type AlertHit,
  type AlertScript,
  type BarRow as Bar,
} from '@katanaview/alerts'
import type { ServedSource } from '@katanaview/market/wire/source'
import { createScriptRunner, type ScriptRunner } from '../alerts/script-runner.ts'
import { createBarAlerts, type BarAlerts } from './bar-alerts.ts'

// 按周期判定的告警在服务里：订 K 线、先取历史、每次更新判一次；指标输出在线程里跑真的 WASM。
// 两段 WASM 是用页面的编译器（packages/script/src/engine.ts 的 compileScript）编出来的，源码写在旁边：
// CLOSE：`out(0, close * input(0)); if (close > 100) out(1, high)`（第 1 槽是标记）；LOOP：onBar 里死循环。
const CLOSE =
  'AGFzbQEAAAABFANgAn98AGABfwF8YAZ8fHx8fHwAAh0CBmthdGFuYQNvdXQAAAZrYXRhbmEFaW5wdXQAAQMCAQIFBAEBAUAHEgIFb25CYXIAAgZtZW1vcnkCAAokASIAQQAgBEEAEAGiEAAgBEQAAAAAAABZQGQEQEEBIAIQAAsL'
const LOOP = 'AGFzbQEAAAABCgFgBnx8fHx8fAADAgEABQQBAQFABxICBW9uQmFyAAAGbWVtb3J5AgAKGgEYAQF8A0AgBkQAAAAAAADwP6AhBgwACwAL'

const MIN = 60_000
const T0 = Date.UTC(2026, 10, 15, 8)
const bar = (k: number, close: number): Bar => ({
  time: T0 + k * MIN,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: 1,
})
const script = (wasm: string, inputs = [1]): AlertScript => ({
  name: 'x',
  wasm,
  inputs,
  outputs: ['line', 'mark'],
  markers: [1],
})

let runner: ScriptRunner | null = null
let judge: BarAlerts | null = null
afterEach(() => {
  judge?.close()
  runner?.close()
  judge = null
  runner = null
})

function rig(history: Bar[]) {
  let book: AlertBook = { alerts: [], log: [] }
  let now = T0
  const hits: AlertHit[] = []
  const failures: string[] = []
  const pushes = new Map<string, (bar: Bar) => void>()
  const source: ServedSource = {
    feed: {
      getBars: async () => history,
      subscribeBars: ({ symbol, interval }: { symbol: string; interval: string }, onBar: (bar: Bar) => void) => {
        pushes.set(`${symbol}|${interval}`, onBar)
        return () => pushes.delete(`${symbol}|${interval}`)
      },
    } as unknown as ServedSource['feed'],
  }
  runner = createScriptRunner(500)
  const real = runner
  /** 跑过哪些模块（按先后）。 */
  const runs: string[] = []
  judge = createBarAlerts({
    alerts: () => book.alerts,
    sourceFor: () => ({ id: 'sim', source }),
    runner: {
      run: (wasm, ...rest) => {
        runs.push(wasm)
        return real.run(wasm, ...rest)
      },
      close: () => real.close(),
    },
    now: () => now,
    fire: (fired) => {
      hits.push(...fired)
      book = recordAlerts(book, fired, [], () => `t${hits.length}`)
    },
    scriptFailed: (_alert, error) => failures.push(error),
    log: () => {},
  })
  const create = (draft: Record<string, unknown>) => {
    const outcome = applyAlertAction(
      book,
      { type: 'create', symbol: 'A.SIM', condition: 'above', price: 0, interval: 'M1', ...draft } as never,
      now,
      () => `a${book.alerts.length + 1}`,
    )
    if (!outcome.result.ok) throw new Error(JSON.stringify(outcome.result))
    book = outcome.book
    judge!.sync()
  }
  /** 推一根并等判完（脚本在线程里跑，异步）。 */
  const push = async (key: string, next: Bar) => {
    now += 1000
    pushes.get(key)!(next)
    const count = hits.length + failures.length
    for (let k = 0; k < 50 && hits.length + failures.length === count; k++) await new Promise((r) => setTimeout(r, 10))
  }
  const ready = async (key: string) => {
    for (let k = 0; k < 100 && !pushes.has(key); k++) await new Promise((r) => setTimeout(r, 5))
    await new Promise((r) => setTimeout(r, 20))
  }
  return { create, push, ready, hits, failures, runs, book: () => book }
}

describe('按周期判定的告警（服务）', () => {
  it('指标输出上穿一个数：历史里已经在线下，推一根越过去就触发，消息里占位符替换好', async () => {
    const r = rig([bar(0, 90), bar(1, 95)])
    r.create({
      subject: { kind: 'plot', script: script(CLOSE, [2]), output: 0 },
      price: 199,
      repeat: 'every',
      message: '{{ticker}} {{interval}} 线={{plot_0}} 收={{close}}',
    })
    await r.ready('A.SIM|M1')
    await r.push('A.SIM|M1', bar(1, 99)) // 2 × 99 = 198：没到
    expect(r.hits).toEqual([])
    await r.push('A.SIM|M1', bar(1, 99.5)) // 199：正好等于，算上穿
    expect(r.hits.map((hit) => hit.message)).toEqual(['A M1 线=199 收=99.5'])
    expect(r.book().log[0]).toMatchObject({ symbol: 'A.SIM', message: 'A M1 线=199 收=99.5' })
  })

  it('收盘一次：盘中越过、收线时回落不触发；下一根收线时在线上才触发', async () => {
    const r = rig([bar(0, 90)])
    r.create({ condition: 'greater', price: 100, repeat: 'close' })
    await r.ready('A.SIM|M1')
    await r.push('A.SIM|M1', bar(1, 105)) // 第 0 根收线（90）：不成立
    await r.push('A.SIM|M1', bar(1, 99)) // 盘中回落
    await r.push('A.SIM|M1', bar(2, 98)) // 第 1 根收线于 99：不成立
    expect(r.hits).toEqual([])
    await r.push('A.SIM|M1', bar(2, 101))
    expect(r.hits).toEqual([])
    await r.push('A.SIM|M1', bar(3, 101)) // 第 2 根收线于 101：成立
    expect(r.hits).toHaveLength(1)
  })

  it('序列标记出现就触发；自选告警各品种各判，记录写触发的品种', async () => {
    const r = rig([bar(0, 90)])
    r.create({
      symbol: '自选',
      symbols: ['A.SIM', 'B.SIM'],
      subject: { kind: 'plot', script: script(CLOSE), output: 1 },
      condition: 'greater',
      price: 0,
      repeat: 'every',
    })
    await r.ready('B.SIM|M1')
    await r.push('A.SIM|M1', bar(1, 99))
    expect(r.hits).toEqual([])
    await r.push('B.SIM|M1', bar(1, 101)) // 收盘 > 100：脚本标了一个标记
    expect(r.hits.map((hit) => hit.symbol)).toEqual(['B.SIM'])
  })

  it('同一路上「只一次」与「每次」两条都成立：两条都触发', async () => {
    const r = rig([bar(0, 90)])
    r.create({ condition: 'greater', price: 100, repeat: 'once' })
    r.create({ condition: 'greater', price: 100, repeat: 'every' })
    await r.ready('A.SIM|M1')
    await r.push('A.SIM|M1', bar(1, 101))
    expect(r.hits.map((hit) => hit.id)).toEqual(['a1', 'a2'])
  })

  it('坏脚本不连累别的品种上的脚本告警；跑不出来的不再跑', async () => {
    const r = rig([bar(0, 90)])
    r.create({ subject: { kind: 'plot', script: script(LOOP), output: 0 }, condition: 'greater', price: 0 })
    r.create({
      symbol: 'B.SIM',
      subject: { kind: 'plot', script: script(CLOSE), output: 0 },
      condition: 'greater',
      price: 100,
      repeat: 'every',
    })
    await r.ready('B.SIM|M1')
    // 两路差不多同时到：A 的死循环先占着线程，B 排在后面。
    r.push('A.SIM|M1', bar(1, 101)).catch(() => {})
    await r.push('B.SIM|M1', bar(1, 101))
    for (let k = 0; k < 150 && (r.hits.length === 0 || r.failures.length === 0); k++)
      await new Promise((done) => setTimeout(done, 20))
    expect(r.failures).toEqual([expect.stringContaining('timeout')])
    expect(r.hits.map((hit) => hit.id)).toEqual(['a2'])
    // A 再来一根：坏脚本记下了，不再跑（不再卡 2 秒、不再报）。
    const loops = r.runs.filter((wasm) => wasm === LOOP).length
    await r.push('A.SIM|M1', bar(2, 102))
    await r.push('B.SIM|M1', bar(1, 99))
    await r.push('B.SIM|M1', bar(2, 105))
    expect(r.hits.map((hit) => hit.id)).toEqual(['a2', 'a2'])
    expect(r.runs.filter((wasm) => wasm === LOOP).length).toBe(loops)
    expect(r.failures).toHaveLength(1)
  })

  it('脚本死循环：按超时结束线程、报一次，不卡住别的告警', async () => {
    const r = rig([bar(0, 90)])
    r.create({ subject: { kind: 'plot', script: script(LOOP), output: 0 }, condition: 'greater', price: 0 })
    r.create({ condition: 'greater', price: 100, repeat: 'every' })
    await r.ready('A.SIM|M1')
    await r.push('A.SIM|M1', bar(1, 101))
    for (let k = 0; k < 100 && r.hits.length === 0; k++) await new Promise((done) => setTimeout(done, 20))
    expect(r.failures).toEqual([expect.stringContaining('timeout')])
    expect(r.hits.map((hit) => hit.id)).toEqual(['a2'])
  })
})
