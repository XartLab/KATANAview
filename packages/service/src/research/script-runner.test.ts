// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, expect, it } from 'vite-plus/test'
import { createScriptRunner, packBars, type ScriptRunner } from './script-runner.ts'

const script = (body: string) =>
  `export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { ${body} }`
const LOOP = script('while (true) {}')
const FINE = script('out(0, close)')
const bars = packBars(
  [60, 65, 80].map((close, i) => ({ time: i * 60_000, open: close, high: close, low: close, close, volume: 1 })),
)
let runner: ScriptRunner
afterEach(() => runner.close())

it('死循环的只停它自己：排在它后面的换个线程照常跑完', { timeout: 120_000 }, async () => {
  runner = createScriptRunner({ runTimeout: 500 })
  const none = new Float64Array()
  const [before, stuck, after, last] = await Promise.all([
    runner.run(FINE, bars, 1, none),
    runner.run(LOOP, bars, 1, none),
    runner.run(FINE, bars, 1, none),
    runner.run('not a script', bars, 1, none),
  ])
  expect(stuck).toMatchObject({ ok: false, error: expect.stringContaining('timeout') })
  for (const run of [before, after]) expect(run.ok && [...run.outputs[0]!]).toEqual([60, 65, 80])
  expect(last).toMatchObject({ ok: false, error: expect.not.stringContaining('timeout') })
})
