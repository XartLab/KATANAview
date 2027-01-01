// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_AUCTION_RULES } from '@katanaview/market/cn-auction-score'
import { I18nProvider } from '@lingui/react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { auctionModel } from '../auction-score-model'
import type { TableData } from '../table-rows'
import { AuctionScoreView } from './AuctionScoreView'
import { FormulaScreenView } from './FormulaScreenView'

beforeAll(() => activateLocale('zh-CN'))

const emptyTable: TableData = { rows: [], fields: null, reason: null, stale: null, exchangeZone: null, cn: false }

describe('Tooltip 触发标签的可访问语义角色（RC-11）', () => {
  it('竞价评分的无竞价成交胶囊与规则徽记均声明非 generic 语义 role="note"', () => {
    const model = auctionModel(
      {
        asOf: Date.parse('2026-09-30T01:25:00Z'),
        rows: [
          {
            symbol: '000001.XSHE',
            name: '高开测试',
            board: 'main',
            price: 10.8,
            changePercent: 0.08,
            amount: 50_000_000,
            volume: 4_600_000,
            lateAmount: 20_000_000,
            prevStreak: 2,
            limit: 'none',
          },
          {
            symbol: '000002.XSHE',
            name: '无成交测试',
            board: 'main',
            price: 10,
            changePercent: 0,
            amount: 0,
            volume: 0,
            lateAmount: 0,
          },
        ],
      },
      {
        asOf: Date.parse('2026-09-29T07:00:00Z'),
        rows: [
          {
            symbol: '000001.XSHE',
            prevClose: 10,
            prevAmount: 100_000_000,
            avgAmount5: 80_000_000,
            prevStreak: 2,
            listedOn: '2020-01-01',
          },
        ],
      },
      DEFAULT_AUCTION_RULES,
    )
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <AuctionScoreView
          model={model}
          rules={DEFAULT_AUCTION_RULES}
          saved={[]}
          view="tiers"
          tier={null}
          minScore={0}
          tradeDate=""
          onLink={() => {}}
        />
      </I18nProvider>,
    )
    expect(html).toMatch(/<span[^>]*class="kc-as-idle"[^>]*role="note"[^>]*>/)
    expect(html).toMatch(/<span[^>]*class="k-tag kc-as-chip"[^>]*role="note"[^>]*data-flag="highOpen"[^>]*>/)
  })

  it('选股公式扫描只数胶囊声明非 generic 语义 role="note"', () => {
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <FormulaScreenView
          hits={emptyTable}
          counts={{ ...emptyTable, rows: [{ id: 'first_board', hits: 0, scanned: 5120, elapsedMs: 120 }] }}
          hidden={[]}
          watch={[]}
          focus={null}
          settings={{}}
          view="table"
          sort="hits"
          date=""
          onLink={() => {}}
        />
      </I18nProvider>,
    )
    expect(html).toMatch(/<span[^>]*class="kc-fs-pill"[^>]*role="note"[^>]*>/)
  })

  it('脚本扫描范围过滤芯片名称声明非 generic 语义 role="note"', () => {
    const source = readFileSync(new URL('../../panels/script-screener/ScriptScreenerBody.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/<span className="kc-sscan-chip-name" tabIndex=\{0\} role="note">/)
  })
})
