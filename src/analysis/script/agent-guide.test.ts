// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { splitReply } from '../reply-tools'
import { scriptGuide } from './agent-guide'
import { compileScript, runScript } from './engine'
import { BAR_FIELDS } from './protocol'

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
    const [ema] = runScript(compiled.module, bars, 1)
    expect(ema[0]).toBe(10)
    expect(ema[2]).toBeGreaterThan(10)
  })
})
