// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Account, PositionRow } from '@katanaview/ledger'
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

/** 缺的开好；还没选过下单账户的替他选上。返回要带着下第一笔的数字货币模拟账户，老用户（选过账户）返回 null。 */
export async function ensurePaperAccounts(
  controller: ConsoleController,
  markets: ReadonlySet<Market>,
  existing: readonly Account[],
): Promise<string | null> {
  const ids = new Map<PaperMarket, string>()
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
  }
  const first = [...ids.values()][0]
  if (!first || controller.store.state.prefs.tradeAccount) return null
  controller.setTradeAccount(first)
  const desk = ids.get('crypto')
  // 已经下过单、手里有仓位的不用带。
  const held = (controller.ledger.query({ kind: 'positions' }) as PositionRow[]).some(
    (row) => row.accountId === desk && Number(row.qty) !== 0,
  )
  return desk && !held ? desk : null
}
