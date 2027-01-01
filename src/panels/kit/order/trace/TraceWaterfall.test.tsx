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
    expect(html).toContain('data-slot="trace-waterfall"')
    expect(count(html, /data-slot="trace-span"/g)).toBe(SETTLED_TURN.spans.length)
    expect(html).toContain('claude</span><span class="sr-only">，模型，完成')
    expect(html).toContain('katana.describe</span><span class="sr-only">，工具，完成')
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
    expect(html).toContain('data-id="t2" data-status="failed"')
    expect(html).toContain('market.history</span><span class="sr-only">，工具，失败')
    expect(html).toContain('>失败</span>')
  })

  it('只有还在跑的画 now 线；结束的轮不画', async () => {
    const running = await render(<TraceWaterfall spans={RUNNING_TURN.spans} now={RUNNING_TURN.now} />)
    expect(running).toContain('class="k-tw-nowline"')
    expect(running).toContain('analysis.stats</span><span class="sr-only">，工具，进行中')
    const settled = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(count(settled, /k-tw-nowline/g)).toBe(0)
  })

  it('等待与交接：夹具里有 wait、handoff 也能画；没有时间的画行不画条，写「无时间」', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(html).toContain('awaiting answer</span><span class="sr-only">，等待')
    expect(html).toContain('backtest</span><span class="sr-only">，交接')
    expect(html).toContain('无时间')
    expect(count(html, /data-slot="trace-bar"/g)).toBe(SETTLED_TURN.spans.length)
  })

  it('默认全展开：有子级的行带展开箭头，保留模型到工具的父子关系', async () => {
    const html = await render(<TraceWaterfall spans={SETTLED_TURN.spans} now={SETTLED_TURN.now} />)
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-level="3"')
  })

  it('全无时间戳也能打开原文，不编造 0ms 耗时', async () => {
    const html = await render(
      <TraceWaterfall
        spans={[
          { id: 'r', name: 'market.quote', kind: 'tool', status: 'failed', startedAt: null, error: '数据源未连接' },
        ]}
        now={9000}
      />,
    )
    expect(html).not.toContain('data-slot="trace-waterfall"')
    expect(html).toContain('数据源未连接')
    expect(html).toContain('无时间')
    expect(html).not.toContain('>0ms<')
  })

  it('没有 span：空态写原因，汇总是 0 和「—」', async () => {
    const html = await render(<TraceWaterfall spans={[]} now={0} />)
    expect(html).toContain('这一轮还没有可画的步骤')
    expect(html).toContain('<span class="v">—</span>')
    expect(count(html, /data-slot="trace-span"/g)).toBe(0)
  })
})
