// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { explainPineDiagnostic, formatPineDiagnostic, localizePineError } from './diagnostics'

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

async function firstDiagnostic(source: string, bars = new Float64Array()) {
  const pine = await loadPine(wasm)
  const reply = pine.run({ source, bars, intervalMs: 60_000, ticker: 'BTCUSDT', tick: 0.01 })
  if (reply.ok || !reply.diagnostics?.length) throw new Error(`expected diagnostic, got: ${JSON.stringify(reply)}`)
  return reply.diagnostics[0]
}

describe('Pine 编译报错中文提示与修改建议', () => {
  it('缺少 //@version=6 时输出中文、行号与修复方式', async () => {
    const source = 'indicator("A")\nplot(close)\n'
    const diag = await firstDiagnostic(source)
    const text = formatPineDiagnostic(diag, source)
    expect(text).toMatch(/^第 1 行：/)
    expect(text).toContain('//@version=6')
    expect(text).not.toContain('Missing //@version=6')
  })

  it('if 后缺少缩进代码块时输出中文、行号与缩进改法', async () => {
    const source = '//@version=6\nindicator("A")\nif close > open\nplot(close)\n'
    const diag = await firstDiagnostic(source)
    const text = formatPineDiagnostic(diag, source)
    expect(text).toMatch(/^第 4 行：/)
    expect(text).toContain('缩进')
    expect(text).toContain('4 个空格')
    expect(text).not.toContain('Expected an indented block')
  })

  it('未定义变量、未知函数与重复声明变量都给出中文原因与改法', async () => {
    const undefVar = '//@version=6\nindicator("A")\nplot(notDefinedVar)\n'
    const d1 = await firstDiagnostic(undefVar)
    expect(formatPineDiagnostic(d1, undefVar)).toMatch(/^第 3 行：.*notDefinedVar/)
    expect(explainPineDiagnostic(d1)).toContain('定义')

    const undefFn = '//@version=6\nindicator("A")\nplot(ta.nope(close))\n'
    const d2 = await firstDiagnostic(undefFn)
    expect(formatPineDiagnostic(d2, undefFn)).toMatch(/^第 3 行：.*ta\.nope/)
    expect(explainPineDiagnostic(d2)).not.toMatch(/not a function/i)

    const redeclare = '//@version=6\nindicator("A")\nx = 1\nx = 2\nplot(x)\n'
    const d3 = await firstDiagnostic(redeclare)
    expect(formatPineDiagnostic(d3, redeclare)).toMatch(/^第 4 行：.*:=/)
  })

  it('指标里调用 strategy.entry 时提示改为 strategy()', async () => {
    const source = '//@version=6\nindicator("A")\nstrategy.entry("L", strategy.long)\n'
    const bars = new Float64Array([1.7e12, 100, 101, 99, 100.5, 10])
    const diag = await firstDiagnostic(source, bars)
    const text = formatPineDiagnostic(diag, source)
    expect(text).toMatch(/^第 3 行：/)
    expect(text).toContain('strategy()')
  })

  it('Worker 超时错误译成中文', () => {
    expect(localizePineError('timeout: ran over 12000 ms')).toContain('超时')
    expect(localizePineError(undefined)).toBeNull()
  })
})
