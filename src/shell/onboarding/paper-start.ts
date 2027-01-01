// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account, PositionRow } from '@katanaview/ledger'
import { readAccounts } from '../../panels/ledger-tables/ledger-view'
import type { ConsoleController } from '../../workspace/store'
import type { Market } from './onboarding-model'

// 引导里选了「先用模拟账户」：进工作台时真的开好、选上，下单面板直接能用。已经有的不再开，也不动已经选好的账户。

export const PAPER_CASH = '100000'

type PaperMarket = 'ashare' | 'crypto'

/** 选的市场要哪几种模拟账户；外汇黄金走 OKX 合约，跟数字货币同一个。 */
export const paperMarketsFor = (markets: ReadonlySet<Market>): PaperMarket[] => [
  ...new Set(
    (['crypto', 'forex', 'cn'] as const)
      .filter((id) => markets.has(id))
      .map((id) => (id === 'cn' ? 'ashare' : 'crypto')),
  ),
]

/** 缺的开好；没选过下单账户、也没接实盘的替他选上。返回要带着下第一笔的数字货币模拟账户，老用户（选过账户）返回 null。 */
export async function ensurePaperAccounts(
  controller: ConsoleController,
  markets: ReadonlySet<Market>,
): Promise<{ failed: boolean; guide: string | null }> {
  // 现查台账，不用引导打开时那份名单：那以后可能已经开过。
  const existing: readonly Account[] = readAccounts(controller.ledger).filter((account) => !account.archivedAt)
  // 有实盘账户就不替他选，哪怕这会儿正好断线。
  const live = existing.some((account) => account.source !== 'paper' && !!account.external)
  const ids = new Map<PaperMarket, string>()
  let failed = false
  for (const market of paperMarketsFor(markets)) {
    const own = existing.find((account) => account.paper?.market === market)
    const result = own
      ? { ok: true, id: own.id }
      : await controller.execution.openPaperAccount({
          name: market === 'ashare' ? t`A 股练习` : t`练习`,
          market,
          initialCash: PAPER_CASH,
          currency: market === 'ashare' ? 'CNY' : 'USDT',
        })
    if (result.ok && result.id) ids.set(market, result.id)
    else failed = true
  }
  const first = [...ids.values()][0]
  if (!first || live || controller.store.state.prefs.tradeAccount) return { failed, guide: null }
  controller.setTradeAccount(first)
  const desk = ids.get('crypto')
  // 已经下过单、手里有仓位的不用带。
  const held = (controller.ledger.query({ kind: 'positions' }) as PositionRow[]).some(
    (row) => row.accountId === desk && Number(row.qty) !== 0,
  )
  return { failed, guide: desk && !held ? desk : null }
}
