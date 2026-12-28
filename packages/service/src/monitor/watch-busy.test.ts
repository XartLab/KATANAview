// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertWatchDraft } from '@katanaview/alerts'
import { afterEach, expect, it } from 'vite-plus/test'
import { createScriptRunner } from '../research/script-runner.ts'
import { cleanup, start, trader } from '../trading/test-support.ts'
import { bar, LIVE, rig, T0 } from './test-support.ts'

afterEach(cleanup)

// 提醒跟下单、急停在同一个服务进程里：脚本死循环、吃满 CPU，加上一大堆指标提醒每一下都在重算时，下单和急停照样马上有回应。

const HEAD = 'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void'
/** 一次下单、急停从发出到回来的上限，毫秒（起步值：人按下去觉不出卡）。 */
const LIMIT_MS = 500

it('脚本死循环、吃满 CPU 时，下单和急停还能及时处理', { timeout: 120_000 }, async () => {
  const { port } = await start()
  const t = await trader(port)
  await t.fill('buy', '1')

  const runner = createScriptRunner()
  let running = 0
  const scripts = {
    run: async (...job: Parameters<typeof runner.run>) => {
      running++
      return runner.run(...job).finally(() => running--)
    },
  }
  const history = Array.from({ length: 1000 }, (_, i) => bar(i, 60 + Math.sin(i / 7) * 5))
  const k = rig({ history, now: T0 + 999 * 60_000 + 1000, scripts })
  const script = (body: string): AlertWatchDraft => ({
    ...LIVE,
    left: { kind: 'script', layer: 's', source: `${HEAD} { ${body} }`, slots: 1, inputs: [], output: 0 },
    label: body,
  })
  const study = (id: string, plot: string, inputs: Record<string, number>): AlertWatchDraft => ({
    ...LIVE,
    left: { kind: 'study', layer: id, study: id, inputs, plot },
    label: id,
  })
  const made: Promise<void>[] = []
  for (let i = 0; i < 5; i++) made.push(k.create({ watch: script(`while (true) {} // ${i}`) }))
  // 跑得完、但每次都把线程占满一秒多的。
  const heavy = 'let sum: f64 = 0; for (let i = 0; i < 1500000; i++) sum += Math.sqrt(<f64>i + close); out(0, sum)'
  made.push(k.create({ watch: script(heavy) }))
  for (let length = 5; length < 27; length++) {
    made.push(k.create({ watch: study('sma', 'sma', { length }) }))
    made.push(k.create({ watch: study('rsi', 'rsi', { length }) }))
  }
  let close = 60
  const pushing = setInterval(() => k.send(999, (close = close === 60 ? 61 : 60)), 50)

  const timed = async <T>(run: () => Promise<T>) => {
    const from = performance.now()
    const result = await run()
    return { result, ms: performance.now() - from }
  }
  const spent: number[] = []
  try {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      const { result, ms } = await timed(() => t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() })))
      expect(result).toMatchObject({ ok: true })
      spent.push(ms)
    }
    expect(running, '死循环的脚本这时候正占着脚本线程').toBeGreaterThan(0)
    const estop = await timed(() => t.cmd('risk.estop'))
    expect(estop.result).toMatchObject({ ok: true })
    expect((estop.result as unknown as { canceled: unknown[] }).canceled).toHaveLength(20)
    spent.push(estop.ms)
    expect(Math.max(...spent)).toBeLessThan(LIMIT_MS)
  } finally {
    clearInterval(pushing)
    k.judge.close()
    await runner.close()
    await Promise.all(made)
  }
})
