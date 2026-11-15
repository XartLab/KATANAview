// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BAR_FIELDS as SERVICE_BAR_FIELDS, createScriptRunner } from '../packages/service/src/alerts/script-runner.ts'
import { parseScript } from '../src/analysis/script/definition'
import { compileScript, runScript } from '../src/analysis/script/engine'
import { AO_SCRIPT, BOLLINGER_SCRIPT, RSI_SCRIPT } from '../src/analysis/script/golden-scripts'
import { BAR_FIELDS } from '../src/analysis/script/protocol'

// 指标脚本在两处跑：页面的 Worker（src/analysis/script/engine.ts 的 runScript）和本机服务给告警跑的线程（packages/service/src/alerts/script-runner.ts）。
// 服务不能引页面的代码（分层），运行的约定只好各写一份；这里拿金样例在两边各跑一遍，逐槽逐根相等，哪边改了约定这里就红。

const closes = Array.from({ length: 80 }, (_, k) => 100 + 10 * Math.sin(k / 5) + (k % 7))
const pack = () => {
  const out = new Float64Array(closes.length * BAR_FIELDS)
  closes.forEach((close, k) => out.set([k * 60_000, close - 1, close + 2, close - 3, close, 10 + k], k * BAR_FIELDS))
  return out
}

describe('服务与页面跑同一段脚本，结果一样', () => {
  it('两边一根 K 线占的格数一样', () => expect(SERVICE_BAR_FIELDS).toBe(BAR_FIELDS))

  for (const [name, script] of [
    ['布林带', BOLLINGER_SCRIPT],
    ['RSI', RSI_SCRIPT],
    ['AO', AO_SCRIPT],
  ] as const)
    it(name, async () => {
      const check = parseScript(JSON.stringify(script))
      if (!check.ok) throw new Error(check.problems.join('; '))
      const { source, outputs, inputs } = check.definition
      const values = inputs.map((input) => Number(input.default))
      const compiled = await compileScript(source)
      if (!compiled.ok) throw new Error(compiled.error)
      const page = runScript(compiled.module, pack(), outputs.length, Float64Array.from(values)).outputs
      const runner = createScriptRunner()
      try {
        const served = await runner.run(Buffer.from(compiled.binary).toString('base64'), pack(), outputs.length, values)
        if (!served.ok) throw new Error(served.error)
        expect(served.outputs.map((column) => [...column])).toEqual(page.map((column) => [...column]))
        expect(page[0]!.some((value) => Number.isFinite(value))).toBe(true)
      } finally {
        runner.close()
      }
    })
})
