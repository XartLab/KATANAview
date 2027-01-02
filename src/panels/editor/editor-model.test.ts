// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { scriptFingerprint } from '../../analysis/script/library'
import { applyEdits, decodeDraft, diagnosticRange, encodeDraft, lineColumn, runtimeErrorProblem } from './editor-model'

describe('脚本编辑器的纯逻辑', () => {
  it('改名的替换套到文本上，没有替换原样返回', () => {
    expect(
      applyEdits('ab cd ab', [
        [0, 2, 'xyz'],
        [6, 8, 'xyz'],
      ]),
    ).toBe('xyz cd xyz')
    expect(applyEdits('ab', [])).toBe('ab')
  })

  it('偏移换成行列：第二行的第三个字符', () => {
    expect(lineColumn('ab\ncdef', 5)).toEqual({ line: 2, column: 3 })
    expect(lineColumn('ab', 99)).toEqual({ line: 1, column: 3 })
  })

  it('诊断的位置夹在文本长度里', () => {
    const range = { start: { line: 1, column: 3, offset: 2 }, end: { line: 1, column: 5, offset: 40 } }
    const diagnostic = { code: 'x', severity: 'error', category: 'syntax', message: 'm', range } as const
    expect(diagnosticRange('abcdef', diagnostic)).toEqual([2, 6])
  })

  it('草稿编码只存指纹不重复存 previous 正文，读回同时兼容新旧两种格式', () => {
    const previous = `indicator('v1')\n//${'a'.repeat(150_000)}`
    const script = `${previous}\nplot(close)`
    const hash = scriptFingerprint(previous)
    const encoded = encodeDraft(script, hash)
    expect(encoded.length).toBeLessThan(script.length + 200)
    expect(encoded).not.toContain('"previous":')
    expect(decodeDraft(encoded)).toEqual({ script, previousHash: hash })

    // 兼容升级前浏览器里留下的旧草稿 `{ previous, script }`。
    const legacyRaw = JSON.stringify({ previous, script })
    expect(decodeDraft(legacyRaw)).toEqual({ script, previous, previousHash: hash })
    expect(decodeDraft('not-json')).toBeNull()
    expect(decodeDraft(null)).toBeNull()
  })

  it('图上回测报错按行号定位到源码非空区间，无行号或越界返回空', () => {
    const code = '//@version=6\nstrategy("T")\n    strategy.exit("x", trail_points=50)'
    const hit = runtimeErrorProblem(code, '第 3 行：暂不支持追踪止损，请改用固定止损价 stop=...')
    expect(hit).not.toBeNull()
    expect(code.slice(hit!.from, hit!.to)).toBe('strategy.exit("x", trail_points=50)')
    expect(hit!.message).toBe('暂不支持追踪止损，请改用固定止损价 stop=...')

    const enHit = runtimeErrorProblem(code, 'Line 2: invalid declaration')
    expect(enHit).not.toBeNull()
    expect(code.slice(enHit!.from, enHit!.to)).toBe('strategy("T")')

    expect(runtimeErrorProblem(code, '第 99 行：越界')).toBeNull()
    expect(runtimeErrorProblem(code, '脚本运行超时')).toBeNull()
  })
})
