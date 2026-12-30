// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { type Account } from '@katanaview/ledger'
import type { ConsoleController } from '../../workspace/store'

export type PaperMarket = 'ashare' | 'crypto'
type Note = { text: string; bad: boolean }

export const useMarketName = () => {
  const { t } = useLingui()
  return (value: PaperMarket | undefined) => (value === 'crypto' ? t`加密` : t`A 股`)
}

/** 发给网关的一步：忙的时候按钮按不动，被拒写原因。 */
export function useGatewayTask() {
  const { t } = useLingui()
  const [note, setNote] = useState<Note | null>(null)
  const [busy, setBusy] = useState(false)
  const run = (task: Promise<{ ok: boolean; message?: string; id?: string }>, done?: (id?: string) => void) => {
    setBusy(true)
    void task
      .then((result) => {
        setNote(result.ok ? null : { text: result.message ?? t`没成功`, bad: true })
        if (result.ok) done?.(result.id)
      })
      .finally(() => setBusy(false))
  }
  return { note, setNote, busy, run }
}

/** 现有的模拟盘账户（归档的不算）。 */
export function usePaperAccounts(controller: ConsoleController): Account[] {
  const { ledger } = controller
  useSelector(ledger.store, (state) => state.version)
  return (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter(
    (item) => item.source === 'paper' && item.archivedAt === null,
  )
}
