// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { parseBullParams, parseBullRows, type PathPoint } from '../bull-history-model'
import { BullHistoryView, type BullHistoryViewProps } from './BullHistoryView'

// 历史牛股件（#2990）：用 react-dom/server 渲染成字符串，看用户看得见的字与结构（排行是虚拟滚动，服务端不出行，行在浏览器测试里看）。

beforeAll(() => activateLocale('zh-CN'))
const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const rows = parseBullRows([
  {
    rank: 1,
    symbol: '600001.XSHG',
    name: '模拟甲',
    board: 'main',
    st: false,
    gainPercent: 0.5187,
    startDate: '2026-01-09',
    topDate: '2026-01-21',
    days: 8,
    startClose: 9.42,
    topClose: 14.31,
    limitUps: 4,
    maxStreak: 3,
    theme: '机器人',
    themeNote: null,
    themeDays: 4,
    drawdownPercent: -0.097,
    afterDays: 5,
    startIndex: 4,
    topIndex: 12,
    archiveFrom: '2025-12-01',
    archiveTo: '2026-12-21',
    archiveDays: 260,
  },
  {
    rank: 2,
    symbol: '600008.XSHG',
    name: '*ST乙',
    board: 'main',
    st: true,
    gainPercent: 0.2155,
    startDate: '2026-01-08',
    topDate: '2026-01-16',
    days: 6,
    startClose: 3,
    topClose: 3.6,
    limitUps: 4,
    maxStreak: 4,
    theme: null,
    themeNote: 'noArchive',
    themeDays: 0,
    drawdownPercent: null,
    afterDays: 2,
    startIndex: 3,
    topIndex: 9,
    archiveFrom: '2025-12-01',
    archiveTo: '2026-12-21',
    archiveDays: 260,
  },
])

const points: PathPoint[] = Array.from({ length: 30 }, (_, k) => ({
  date: `2026-01-${String(k + 1).padStart(2, '0')}`,
  close: 9 + k * 0.2,
  limitUp: k >= 9 && k <= 12,
  segment: 0,
}))

const props = (extra: Partial<BullHistoryViewProps> = {}): BullHistoryViewProps => ({
  rows,
  pending: false,
  reason: null,
  incomplete: null,
  params: parseBullParams({ days: '20' }),
  onParams: () => {},
  path: { points: [], pending: false, reason: null },
  onLink: () => {},
  ...extra,
})

describe('历史牛股件', () => {
  it('写回看范围（存档起止与天数）与只数；没选时右边是题材分布与提示', () => {
    const html = render(<BullHistoryView {...props()} />)
    expect(html).toContain('回看范围 2025-12-01 至 2026-12-21（日线存档 260 个交易日），前复权收盘')
    expect(html).toContain('2 只')
    expect(html).toContain('点一行看走势、涨停路径与同期对照')
    expect(html).toContain('机器人')
    expect(html).not.toContain('data-testid="bull-chart"')
  })

  it('选中一只：小图带启动、见顶两个圈与涨停打点，读数写涨停、连板、回撤、题材，同期对照列出另一只', () => {
    const html = render(
      <BullHistoryView
        {...props({
          params: parseBullParams({ days: '20', pick: '600001.XSHG' }),
          path: { points, pending: false, reason: null },
        })}
      />,
    )
    expect(html).toContain('data-testid="bull-chart"')
    expect(html).toContain('data-marker="start"')
    expect(html).toContain('data-marker="top"')
    expect(html.match(/data-limit-up=/g)).toHaveLength(4)
    expect(html).toContain('+51.87%')
    expect(html).toContain('启动 2026-01-09 · 9.42')
    expect(html).toContain('见顶 2026-01-21 · 14.31')
    expect(html).toContain('8 个交易日')
    expect(html).toContain('4 次')
    expect(html).toContain('3 板')
    expect(html).toContain('−9.70%')
    // 乙的区间 3–9 跟甲 4–12（9 天）重叠 6 天，67%。
    expect(html).toContain('data-testid="bull-peers"')
    expect(html).toContain('*ST乙')
    expect(html).toContain('67%')
  })

  it('不足 5 日与没有涨停原因存档照实写', () => {
    const html = render(
      <BullHistoryView
        {...props({ params: parseBullParams({ pick: '600008.XSHG' }), path: { points, pending: false, reason: null } })}
      />,
    )
    expect(html).toContain('不足 5 日')
    expect(html).toContain('见顶后只有 2 个交易日')
    expect(html).toContain('无涨停原因存档')
  })

  it('存档不够：写服务给的原因，不画表', () => {
    const html = render(<BullHistoryView {...props({ rows: [], reason: '存档覆盖 10 天，不足 20 日' })} />)
    expect(html).toContain('存档覆盖 10 天，不足 20 日')
    expect(html).toContain('data-testid="bull-reason"')
    expect(html).not.toContain('data-testid="bull-detail"')
  })

  it('要的 N 不够、服务给了小一档（#2993）：写明不足几日、下面是几日，给「改选 10 日」，够不着的档灰着写原因', () => {
    const short = rows.map((row) => ({ ...row, archiveDays: 15, window: 10 }))
    const html = render(<BullHistoryView {...props({ rows: short, params: parseBullParams({ days: '20' }) })} />)
    expect(html).toContain('data-testid="bull-fallback"')
    expect(html).toContain('存档只覆盖 15 个交易日，不足 20 日；下面是能算的最长窗口 10 日')
    expect(html).toContain('改选 10 日')
    expect(html).toContain('存档覆盖 15 天，不足 60 日')
    // 要的那一档够了就不出提示。
    expect(
      render(<BullHistoryView {...props({ rows: short, params: parseBullParams({ days: '10' }) })} />),
    ).not.toContain('bull-fallback')
  })

  it('板块标签按钮：筛掉的写成「已筛掉」，aria-pressed 是 false', () => {
    const html = render(<BullHistoryView {...props({ params: parseBullParams({ exclude: 'st' }) })} />)
    expect(html).toMatch(/aria-pressed="false"[^>]*title="已筛掉ST/)
  })
})
