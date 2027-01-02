// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineEngine } from '@katanaview/pine-wasm'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { callAt, declaredNames, insideLiteral, wordAt } from './pine-context'
import { distance, nameFix, suggestName } from './pine-assist'
import { PINE_REFERENCE, pineEntry } from './pine-reference'

const root = new URL('../../../packages/pine-wasm/', import.meta.url)
const rust = (path: string) => readFileSync(new URL(`upstream/src/pine/${path}`, root), 'utf8').split('#[cfg(test)]')[0]
let engine: PineEngine
beforeAll(async () => {
  engine = await loadPine(readFileSync(new URL('wasm/pine.wasm', root)))
})

/** 引擎说「没这个名字」的诊断。 */
function unknown(line: string): string[] {
  const result = engine.run({
    source: `//@version=6\nstrategy("t")\n${line}\n`,
    bars: new Float64Array(),
    intervalMs: 60_000,
    ticker: '',
    tick: 0.01,
    inputs: {},
  })
  const diagnostics = result.ok ? result.warnings : (result.diagnostics ?? [])
  return diagnostics.filter((d) => /^PINE305[013]$/.test(d.code)).map((d) => d.message)
}

describe('函数说明跟引擎对得上', () => {
  it('核对办法本身管用：乱写的名字引擎会报', () => {
    expect(unknown('x = ta.nosuch(close, 3)')).not.toEqual([])
    expect(unknown('x = nosuch(close)')).not.toEqual([])
    expect(unknown('x = color.nosuch')).not.toEqual([])
  })
  it('写进表里的每个名字引擎都认识', () => {
    const wrong = PINE_REFERENCE.filter((e) => !['indicator', 'strategy', 'library'].includes(e.name)).flatMap((e) =>
      unknown(e.parameters ? `x = ${e.name}${e.types}()` : `x = ${e.name}`)
        .filter((message) => message.includes(e.name))
        .map((message) => `${e.name}: ${message}`),
    )
    expect(wrong).toEqual([])
  })
  it('例子都能过引擎检查', () => {
    const wrong = PINE_REFERENCE.filter((e) => e.example && !['indicator', 'strategy'].includes(e.name)).flatMap(
      (e) => {
        const known = 'fast = ta.ema(close, 5)\nslow = ta.ema(close, 9)\nbuy = close > open\natr = ta.atr(14)\n'
        const result = engine.run({
          source: `//@version=6\nstrategy("t")\n${known}${e.example}\n`,
          bars: new Float64Array(),
          intervalMs: 60_000,
          ticker: '',
          tick: 0.01,
          inputs: {},
        })
        return result.ok ? [] : [`${e.name}: ${result.error}`]
      },
    )
    expect(wrong).toEqual([])
  })
  it('引擎支持的指标、数学、文字、数组、字典函数一个不漏', () => {
    const list = (path: string, start: string) => {
      const text = rust(path)
      const from = text.indexOf(start)
      expect(from, `${path} 里找不到 ${start}`).toBeGreaterThan(-1)
      return [...text.slice(from, text.indexOf('];', from)).matchAll(/"([^"]+)"/g)].map((m) => m[1])
    }
    const names = [
      ...list('builtins/math.rs', 'SUPPORTED'),
      ...list('builtins/strings.rs', 'SUPPORTED'),
      ...list('builtins/array.rs', 'KNOWN:'),
      ...list('builtins/ta/mod.rs', 'SUPPORTED'),
      ...list('builtins/ta/extra.rs', 'FUNCTIONS'),
      ...list('compiler/registry.rs', 'TA_INLINE'),
      ...list('inputs/arguments.rs', 'FUNCTIONS'),
      ...list('builtins/map.rs', 'NAMES'),
    ]
    expect(names.length).toBeGreaterThan(150)
    expect([...new Set(names)].filter((name) => !pineEntry(name, true)?.parameters && name !== 'array.new')).toEqual([])
  })
  it('没有重复，也没有空说明', () => {
    const keys = PINE_REFERENCE.map((e) => `${e.name}${e.parameters ? '()' : ''}`)
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([])
    expect(PINE_REFERENCE.filter((e) => !e.text).map((e) => e.name)).toEqual([])
  })
})

describe('光标在哪个函数的第几个参数', () => {
  const at = (text: string) => {
    const call = callAt(text.replace('|', ''), text.indexOf('|'))
    return call && [call.entry.name, call.active]
  }
  it('按逗号数，括号和字符串里的逗号不算', () => {
    expect(at('ta.ema(|')).toEqual(['ta.ema', 0])
    expect(at('ta.ema(close, |20)')).toEqual(['ta.ema', 1])
    expect(at('ta.ema(math.max(open, close), |')).toEqual(['ta.ema', 1])
    expect(at('ta.ema(math.max(open, |')).toEqual(['math.max', 1])
    expect(at('plot(close, "a,b(", |')).toEqual(['plot', 2])
    expect(at('plot([1, 2], |')).toEqual(['plot', 1])
  })
  it('写了名字就按名字找；认不出的名字不指错', () => {
    expect(at('plot(close, color=|')).toEqual(['plot', 2])
    expect(at('plot(close, nosuch=|')).toEqual(['plot', -1])
    expect(at('plot(close == |')).toEqual(['plot', 0])
  })
  it('不在调用里没有提示；自己写的函数有', () => {
    expect(at('x = (close + |')).toBeNull()
    expect(at('ta.ema(close, 3)|')).toBeNull()
    expect(at('f(a, int b = 2) =>\n    a + b\nx = f(1, |')).toEqual(['f', 1])
  })
})

describe('名字', () => {
  it('收下脚本里声明的变量和函数', () => {
    const source = [
      'len = input.int(20)',
      'var float total = 0.0',
      'total := total + 1',
      '[mid, up] = f()',
      'f(x, y = 2) => x',
      '// 注释里 no = 1',
      'if len == 3',
    ].join('\n')
    expect(
      declaredNames(source)
        .map((e) => e.name)
        .sort(),
    ).toEqual(['f', 'len', 'mid', 'total', 'up'])
    expect(declaredNames(source).find((e) => e.name === 'f')?.parameters).toEqual([
      { name: 'x', optional: false },
      { name: 'y', optional: true },
    ])
  })
  it('字符串和注释里不补全', () => {
    expect(insideLiteral('x = "ta.')).toBe(true)
    expect(insideLiteral('x = "a" + ta.')).toBe(false)
    expect(insideLiteral('x = 1 // ta.')).toBe(true)
    expect(insideLiteral('x = "http://a" + ta.')).toBe(false)
    expect(insideLiteral('x = "a\\" ta.')).toBe(true)
  })
  it('取整个带点的名字，分清函数和变量', () => {
    expect(wordAt('x = ta.ema(close, 3)', 8)).toMatchObject({ name: 'ta.ema', call: true })
    expect(wordAt('x = ta.ema(close, 3)', 13)).toMatchObject({ name: 'close', call: false })
    expect(wordAt('"close"', 3)).toBeNull()
    expect(pineEntry('time', false)?.parameters).toBeNull()
    expect(pineEntry('time', true)?.parameters).not.toBeNull()
  })
})

describe('名字写错时给出改法', () => {
  it('漏了前缀、打错字都能猜到；差太多不乱猜', () => {
    expect(suggestName('ema', true, '')).toBe('ta.ema')
    expect(suggestName('clsoe', false, '')).toBe('close')
    expect(suggestName('ta.crosover', true, '')).toBe('ta.crossover')
    expect(suggestName('totla', false, 'total = 1')).toBe('total')
    expect(suggestName('zzzzzz', false, '')).toBeNull()
  })
  it('只管引擎说「不认识这个名字」的那几种错', () => {
    expect(nameFix('PINE3051', 'x = ema(close, 3)', 4, 7)).toBe('ta.ema')
    expect(nameFix('PINE2008', 'x = ema(close, 3)', 4, 7)).toBeNull()
  })
  it('数差几个字：对调算一处，超过上限就停', () => {
    expect(distance('clsoe', 'close', 2)).toBe(1)
    expect(distance('a', 'abcdef', 2)).toBe(3)
  })
})
