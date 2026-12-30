// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory, useLiveQuotes } from '../../connections/sources/data-sources'
import { usePanelHost } from '../kit/host'
import type { TargetPortfolio } from '../kit/order/targets'
import { usePositionBookInput } from '../ledger-tables/use-book-input'
import { buildRebalance, specFromDirectory, tradeRules } from './rebalance'

// 再平衡台和组合资产共用账户、行情、在途与目标权重口径。此处只读，编辑留在再平衡台。
export function useRebalance(target: TargetPortfolio | null, threshold = 1.5) {
  const host = usePanelHost()
  const extra = useMemo(() => (target ? target.items.map((item) => item.instrument) : []), [target])
  const input = usePositionBookInput(extra)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  // 目标里还没持有过的新品种台账里没有规格：用品种目录补（现货 / 永续 / 交割合约），目录也没有就是「无规格」
  const book = useMemo(() => {
    const specs = new Map(input.specs)
    for (const instrument of extra) {
      const found = directory?.byRef.get(instrument)
      const made = found && !specs.has(instrument) ? specFromDirectory(found) : null
      if (made) specs.set(instrument, made)
    }
    return { ...input, specs }
  }, [input, directory, extra])

  // 取交易规则的时刻：整手不随时段变，打开面板时取一次就够
  const [openedAt] = useState(() => Date.now())
  // 涨跌停要昨收：行情（Quote24h.prevClose）经服务进前端，没有昨收的品种不算涨跌停价
  const quoteRefs = useMemo(() => {
    if (!target) return []
    const scope = new Set(target.accountIds)
    const held = book.positions.filter((position) => scope.has(position.accountId))
    return [...new Set([...held.map((position) => position.instrument), ...extra])]
  }, [book.positions, extra, target])
  const quotes = useLiveQuotes(quoteRefs, connections)
  const rules = useMemo(
    () =>
      tradeRules(
        book.specs,
        (ref) => directory?.byRef.get(ref),
        openedAt,
        (ref) => quotes.get(ref)?.prevClose,
      ),
    [book.specs, directory, openedAt, quotes],
  )
  const result = useMemo(
    () => (target ? buildRebalance({ book, target, rules, threshold }) : null),
    [book, target, rules, threshold],
  )
  return { input, result }
}
