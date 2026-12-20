// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../../../i18n/i18n'
import { TraceWaterfall } from './TraceWaterfall'
import { RUNNING_TURN, SETTLED_TURN } from './trace.fixtures'

const render = async (node: ReactNode) => {
  await activateLocale('zh-CN')
  return renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
}
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0

describe('TraceWaterfall 运行时间线', () => {
  it('汇总条：时长、模型调用、工具调用、错误各一格；行数 = span 数（子级展开时）', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(count(html, /data-trace-row=""/g)).toBe(SETTLED_TURN.spans.length)
    expect(count(html, /data-kind="tool"/g)).toBe(4)
    expect(count(html, /data-kind="model"/g)).toBe(2)
    const values = [
      ...html.matchAll(
        /<span class="t">([^<]+)<\/span><span class="v">(?:<span class="k-live-flash">)?([^<]+)<\/span>/g,
      ),
    ].map((m) => [m[1], m[2]])
    expect(values).toEqual([
      ['时长', '9.0s'],
      ['模型调用', '2'],
      ['工具调用', '4'],
      ['错误', '1'],
    ])
    // 错误数非零用下行色。
    expect(html).toContain('k-lcd fill tone-down')
  })

  it('失败的行带失败状态，读数里写「失败」，不只靠颜色', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(count(html, /data-status="failed"/g)).toBe(1)
    expect(html).toMatch(/<span class="kc-trace-label[^"]*" aria-hidden="true"[^>]*>[^<]*失败<\/span>/)
  })

  it('只有还在跑的画 now 线；结束的轮不画', async () => {
    const running = await render(<TraceWaterfall spans={RUNNING_TURN.spans} now={RUNNING_TURN.now} />)
    expect(count(running, /class="kc-trace-now"/g)).toBe(1)
    const settled = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(count(settled, /kc-trace-now/g)).toBe(0)
  })

  it('等待与交接：夹具里有 wait、handoff 也能画；没有时间的画行不画条，写「无时间」', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(html).toContain('data-kind="wait"')
    expect(html).toContain('data-kind="handoff"')
    expect(html).toContain('无时间')
    expect(count(html, /data-trace-bar=""/g)).toBe(SETTLED_TURN.spans.length - 1)
  })

  it('默认全展开：有子级的行带展开箭头，子级缩进 14px', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('padding-left:22px')
  })

  it('没有 span：空态写原因，汇总是 0 和「—」', async () => {
    const html = await render(<TraceWaterfall spans={[]} now={0} />)
    expect(html).toContain('这一轮还没有可画的步骤')
    expect(html).toContain('<span class="v">—</span>')
    expect(count(html, /data-trace-row/g)).toBe(0)
  })
})
