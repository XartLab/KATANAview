// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { splitReply } from '../reply-tools'
import { scriptGuide } from './agent-guide'
import { DEFINITION_WORDS, OUTPUT_KINDS, OUTPUT_WORDS } from './definition'
import { compileScript, runScript } from '@katanaview/script/engine'
import { BAR_FIELDS, MAX_OBJECTS } from './protocol'

beforeAll(() => activateLocale('zh-CN'))

describe('给 Agent 的指标脚本说明', () => {
  it('说明里的例子照原样交回来能过校验、能编译、能跑出数', async () => {
    const script = splitReply(scriptGuide()).find((segment) => segment.kind === 'script')
    expect(script?.kind === 'script' && script.check.ok).toBe(true)
    if (script?.kind !== 'script' || !script.check.ok) return
    const compiled = await compileScript(script.check.definition.source)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const bars = new Float64Array(3 * BAR_FIELDS)
    ;[10, 11, 12].forEach((close, index) => bars.set([index, close, close, close, close, 1], index * BAR_FIELDS))
    // 例子的参数是长度：长度 1 时 EMA 就是收盘价，长度越长越慢。
    const [fast] = runScript(compiled.module, bars, 1, new Float64Array([1])).outputs
    expect([...fast]).toEqual([10, 11, 12])
    const [slow] = runScript(compiled.module, bars, 1, new Float64Array([20])).outputs
    expect(slow[0]).toBe(10)
    expect(slow[2]).toBeGreaterThan(10)
    expect(slow[2]).toBeLessThan(11)
  })

  it('词表里的每个词，说明里都有它的名字和它那句说明', () => {
    const guide = scriptGuide()
    for (const word of [...DEFINITION_WORDS, ...OUTPUT_WORDS]) {
      expect(word.note.length).toBeGreaterThan(0)
      expect(guide, `词 ${word.name} 没写进说明`).toContain(`- ${word.name}`)
      expect(guide, `词 ${word.name} 的说明没写进说明`).toContain(word.note)
    }
  })

  it('每种 kind 说明里都写了，background、paint 的语义也在', () => {
    const guide = scriptGuide()
    for (const kind of OUTPUT_KINDS) expect(guide, `kind ${kind} 没写进说明`).toContain(kind)
    expect(guide).toContain('序号大的盖住序号小的')
    // candles 与 ohlc：本槽是收、三个 none 槽给开高低、缺值那根不画。
    expect(guide).toContain('本槽的值是收')
    expect(guide).toContain('那一根不画')
  })

  it('画对象的四个导入、id 与 ago 的规矩、500 个上限都写在说明里', () => {
    const guide = scriptGuide()
    for (const call of ['seg(kind: i32', 'rect(kind: i32', 'stop(kind: i32', 'remove(kind: i32'])
      expect(guide, call).toContain(call)
    expect(guide).toContain('同一个 (kind, id) 再调 seg / rect 是改')
    expect(guide).toContain(`最多同时 ${MAX_OBJECTS} 个`)
  })
})
