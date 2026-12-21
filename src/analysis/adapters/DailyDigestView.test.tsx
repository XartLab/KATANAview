// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import type { TableData } from '../table-rows'
import { DailyDigestView } from './DailyDigestView'

const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const day = (date: string) => ({ date, limitUp: 30, broken: 10, theme1: 'AI', theme1Count: 3 })
const table = (rows: Record<string, unknown>[]): TableData => ({
  rows,
  fields: null,
  reason: null,
  stale: null,
  incomplete: null,
  exchangeZone: 'Asia/Shanghai',
  cn: true,
})
const members = table([{ symbol: '600001.XSHG', name: '甲', reasons: 'AI', streakLabel: '首板' }])

describe('每日数据汇总的题材抽屉', () => {
  const props = {
    data: table([day('2026-12-02'), day('2026-12-03')]),
    members,
    membersDate: '2026-12-03',
    pick: { date: '2026-12-03', theme: 'AI' },
    onPick: () => {},
    onLink: () => {},
  }

  it('选中那天在表里：抽屉画那天这个题材的个股', () => {
    const html = render(<DailyDigestView {...props} through={null} />)
    expect(html).toContain('kc-an-digest-drawer')
    expect(html).toContain('甲')
  })

  it('PIT：交易日切到更早、选过的那天已在终点之后，抽屉不画（#2685 评审）', () => {
    const html = render(<DailyDigestView {...props} through="2026-12-02" />)
    expect(html).not.toContain('kc-an-digest-drawer')
    expect(html).not.toContain('甲')
  })
})
