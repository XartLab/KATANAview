// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { DailyEntry } from '../../connections/sources/daily-prepare'
import { DailyStatusTag } from './DailyStatusTag'

// 行上的缺日 K 标记（W19）：三种字照 TSP（补齐中 / 待配置 / 待数据），悬停说原因，补齐中不能点。

const render = (entry: DailyEntry) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DailyStatusTag entry={entry} onRetry={() => {}} />
    </I18nProvider>,
  )

describe('缺日 K 标记', () => {
  it('补齐中：写开始的时刻与为什么可能慢（后台优先级），不编进度', () => {
    const since = new Date(2026, 11, 4, 14, 3, 12).getTime()
    const html = render({ state: 'preparing', since })
    expect(html).toContain('14:03:12 开始补近一年的日 K')
    expect(html).toContain('后台优先级，实时行情与正在看的图先走')
    expect(render({ state: 'preparing' })).toContain('后台优先级')
  })
  it('补齐中：中性、不能点', () => {
    const html = render({ state: 'preparing' })
    expect(html).toContain('>补齐中<')
    expect(html).toContain('is-busy')
    expect(html).toContain('disabled')
  })
  it('待配置：说数据源不在本机服务里；只读仓库说被占着', () => {
    expect(render({ state: 'unsupported', reason: 'no_source' })).toContain('>待配置<')
    expect(render({ state: 'unsupported', reason: 'no_source' })).toContain('数据源不在本机服务里')
    expect(render({ state: 'unsupported', reason: 'read_only' })).toContain('只能读不能写')
    expect(render({ state: 'unsupported', reason: 'no_hard_links' })).toContain('不支持硬链接')
    expect(render({ state: 'unsupported', reason: 'lock_failed' })).toContain('写入锁建不了')
  })
  it('待数据：失败带原因原文，缺几天写天数，都能点重试', () => {
    const failed = render({ state: 'failed', reason: 'HTTP 429' })
    expect(failed).toContain('>待数据<')
    expect(failed).toContain('上次补日 K 失败：HTTP 429。点一下重试')
    expect(failed).not.toContain('disabled')
    expect(render({ state: 'missing', days: 12 })).toContain('缺 12 个交易日')
    expect(render({ state: 'no_data' })).toContain('数据源没给这个品种近一年的日 K')
  })
})
