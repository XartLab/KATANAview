// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@katana-ui/react'
import type { Ledger } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { readBracketEntries, type BracketEntry } from './order-brackets'

export function OrderBracketsButton({
  ctx,
  accountId,
  canceling,
}: {
  ctx: PanelContext
  accountId: string
  canceling: ReadonlySet<string>
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const unverified = useSelector(host.execution.store, (state) => state.unverified)
  const entries = useLedgerRead(
    useCallback((ledger: Ledger) => readBracketEntries(ledger, accountId), [accountId]),
  ).filter((o) => !canceling.has(o.id) && !unverified.some((item) => item.orderId === o.id))
  const open = (entry: BracketEntry) => ctx.openPanelDialog('brackets', entry)
  const first = entries[0]
  if (!first) return null
  if (entries.length === 1) return <Button size="sm" onClick={() => open(first)}>{t`止盈止损`}</Button>
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">{t`止盈止损`}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {entries.map((entry) => (
          <DropdownMenuItem key={entry.id} onSelect={() => open(entry)}>
            {instrumentCode(entry.instrument)} · {entry.side === 'buy' ? t`买入` : t`卖出`} {entry.qty} @ {entry.price}{' '}
            · {entry.id}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
