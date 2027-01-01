// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { marketHead } from '../market-head-model'
import { outcomeStocks } from '../seal-outcome-model'
import { laneStocks, themeLanes } from '../theme-lanes-model'
import { MarketHeadView } from './MarketHeadView'
import { SealOutcomeView } from './SealOutcomeView'
import { ThemeLanesView } from './ThemeLanesView'

beforeAll(() => activateLocale('zh-CN'))
const render = (node: ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const at = (day: string, clock: string) => Date.parse(`2026-12-${day}T${clock}:00+08:00`)
const stale = <em>停在 14:32</em>

describe('看板的三个新件（#3124）', () => {
  it('报头：没取到的数写「—」不写 0；取不到新的时带上停在几点', () => {
    const head = marketHead({
      latest: '2026-12-25',
      indices: [],
      breadth: [],
      sentiment: [],
      history: [],
      intraday: [],
    })
    const html = render(<MarketHeadView head={head} stale={stale} />)
    expect(html).toContain('—')
    expect(html).toContain('停在 14:32')
  })

  it('题材龙头：写只数，主角是涨停最多的题材和带头的；没有票时只写原因', () => {
    const stocks = laneStocks(
      ['a', 'b'].map((symbol, index) => ({
        symbol,
        name: `票${symbol}`,
        firstSealedAt: at('25', `09:4${index}`),
        reasons: '机器人',
        opens: 0,
      })),
      [
        { symbol: 'a', streak: 1 },
        { symbol: 'b', streak: 2 },
      ],
    )
    const shared = { empty: '没有涨停', day: '2026-12-25', end: 240, onStock: () => {} }
    const html = render(<ThemeLanesView {...shared} lanes={themeLanes(stocks, [])} total={2} stale={stale} />)
    expect(html).toMatch(/theme-lead.*机器人.*龙头.*票b/)
    expect(html).toContain('停在 14:32')
    expect(render(<ThemeLanesView {...shared} lanes={[]} total={0} />)).toContain('没有涨停')
  })

  it('打板盈亏：昨天封的写平均与几成赚钱，跌停写集中在哪', () => {
    const stocks = outcomeStocks({
      prev: [
        { symbol: 'a', name: '票a', prevSealedAt: at('24', '09:40'), changePercent: 0.1, prevStreak: 1 },
        { symbol: 'b', name: '票b', prevSealedAt: at('24', '10:40'), changePercent: -0.04, prevStreak: 1 },
      ],
      limitUp: [],
      broken: [],
      limitDown: [],
    })
    const down = { count: 3, industries: [{ industry: '地产', count: 2 }] }
    const html = render(<SealOutcomeView stocks={stocks} down={down} empty="没有" stale={stale} onStock={() => {}} />)
    expect(html).toContain('+3.0%')
    expect(html).toContain('50%')
    expect(html).toContain('地产')
    expect(html).toContain('停在 14:32')
  })
})
