// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript } from './definition'

const ok = {
  title: 'EMA 21',
  outputs: [{ title: 'EMA', kind: 'line', color: '#e85a12' }],
  source: 'export function onBar(): void {}',
}

beforeAll(() => activateLocale('zh-CN'))

describe('指标脚本的声明', () => {
  it('合规的声明：overlay 默认叠在主图上', () => {
    expect(parseScript(JSON.stringify(ok))).toEqual({ ok: true, definition: { ...ok, overlay: true } })
  })

  it('逐项说出不合规的地方', () => {
    const check = parseScript(
      JSON.stringify({ title: '', outputs: [{ title: 'x', kind: 'pie', color: 'red' }], source: '' }),
    )
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.problems).toHaveLength(4)
  })

  it('不是 JSON、太长都不收', () => {
    expect(parseScript('{').ok).toBe(false)
    expect(parseScript(' '.repeat(40_000)).ok).toBe(false)
  })

  it('切到英文时原因写英文', async () => {
    await activateLocale('en')
    const check = parseScript('[]')
    expect(check).toEqual({ ok: false, problems: ['The definition must be an object'] })
    await activateLocale('zh-CN')
  })
})
