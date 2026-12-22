// SPDX-License-Identifier: AGPL-3.0-only
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { ProtectDialog } from '../ledger-tables/ProtectDialog'
import { checkBracketEntry, type BracketEntry } from './order-brackets'

export function OrderBracketsDialog(props: PanelDialogProps) {
  const host = usePanelHost()
  const entry = props.params as BracketEntry | undefined
  if (!entry?.id || typeof entry.qty !== 'string' || !entry.current || typeof entry.version !== 'string') return null
  return <ProtectDialog {...props} entry={entry} beforeConfirm={() => checkBracketEntry(host, props.ctx, entry)} />
}
