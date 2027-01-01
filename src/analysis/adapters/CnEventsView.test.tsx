// SPDX-License-Identifier: AGPL-3.0-only
import { CN_EVENT_CATEGORIES } from '@katanaview/market/wire/cn/events'
import { I18nProvider } from '@lingui/react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { eventsOf } from '../cn-events-model'
import { CnEventsView } from './CnEventsView'
import fixture from '../cn-events.fixture.json'

beforeAll(() => activateLocale('zh-CN'))

const css = readFileSync(new URL('../../styles/cn-events.css', import.meta.url), 'utf8')

// 锚定 2026-12-08（周二）的模拟事件（cn-events.fixture.json：本机服务的模拟源在 Rust 归一后存下的表）：明天 12-09 有新股申购与股权登记 2 件，没有解禁与停复牌。
const render = async (kinds: string[], stale: { at: number; reason: string } | null = null, today = '2026-12-08') => {
  const rows = eventsOf(fixture.rows as never)
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <CnEventsView
        rows={rows}
        anchor="2026-12-08"
        today={today}
        watchlist={[]}
        view="list"
        kinds={kinds}
        focus={null}
        focusDay={null}
        reason={null}
        stale={stale as never}
        incomplete={null}
        onLink={() => {}}
      />
    </I18nProvider>,
  )
}

describe('A 股事件日历件', () => {
  it('读数说的是日历本身：筛成「解禁 + 停复牌」后明日事件仍是 2 件，本周解禁市值与新股数不变；列表照筛', async () => {
    const all = await render([])
    const picked = await render(['unlock', 'suspension'])
    const readouts = (html: string) =>
      [...html.matchAll(/data-slot="metric-value"><span[^>]*>([^<]*)</g)].map((m) => m[1])
    expect(readouts(all)[0]).toBe('2 件')
    expect(readouts(picked)).toEqual(readouts(all))
    // 列表照筛：明天那组（新股、分红）不出现。
    expect(all).toContain('模拟新股')
    expect(picked).not.toContain('模拟新股')
  })

  it('类别药丸带同色的色点（窄格周历只剩色点，药丸是图例）：药丸次序与样式表按次序上的色一致', async () => {
    const html = await render([])
    const pills = [...html.matchAll(/<span class="k-chip-label">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(pills).toEqual(['解禁', '新股', '分红送转', '业绩预约', '停复牌'])
    const colors = [...css.matchAll(/\.kc-ev-pills \.k-chip:nth-child\((\d)\) \{\s*--ev-pill: var\(--ev-(\w+)\)/g)].map(
      (m) => [Number(m[1]), m[2]],
    )
    expect(colors).toEqual(CN_EVENT_CATEGORIES.map((category, index) => [index + 1, category]))
    expect(css).toMatch(/\.kc-ev-pills \.k-chip::before \{[^}]*background: var\(--ev-pill\)/)
  })

  it('「今天」「明天」对着真正的今天说：隔着周末写下个交易日，看往日只写日期', async () => {
    const tags = (html: string) =>
      [...html.matchAll(/class="kc-ev-day-tag">([^<]*)<.*?class="kc-ev-day-date">([^<]*)</g)].map((m) => [m[1], m[2]])
    const live = await render([])
    expect(tags(live)).toContainEqual(['明天', '12-09 周三'])
    expect(live).toContain('明日 12-09 事件')
    const saturday = await render([], null, '2026-12-12')
    expect(tags(saturday)).toEqual([['下个交易日', '12-14 周一']])
    const later = await render([], null, '2026-12-26')
    expect(tags(later)).toEqual([])
    expect(later).toContain('>12-09 事件')
    expect(later).not.toMatch(/明[天日]/)
  })

  it('刷新失败留着旧表时，最上面写「停在 几点 · 原因」，旧日程照画', async () => {
    const html = await render([], { at: Date.parse('2026-12-08T14:32:00+08:00'), reason: '东方财富数据中心连不上' })
    expect(html).toMatch(
      /class="kc-stale-note"[^>]*><span class="kc-stale-note-text">停在 \d{2}:\d{2} · 东方财富数据中心连不上</,
    )
    expect(html).toContain('模拟新股')
    expect(await render([])).not.toContain('kc-stale-note')
  })

  it('窄格日历头裁剪并收起星期标记，避免「下个交易日 / 周五」与日期、计数叠字', () => {
    expect(css).toMatch(/\.kc-ev-cell-head \{[^}]*overflow: hidden/)
    expect(css).toMatch(/\.kc-ev-cell-day \{[^}]*min-width: 0[^}]*overflow: hidden[^}]*text-overflow: ellipsis/)
    expect(css).toMatch(/@container \(max-width: 420px\) \{[\s\S]*\.kc-ev-cell-day \{[^}]*display: none/)
  })
})
