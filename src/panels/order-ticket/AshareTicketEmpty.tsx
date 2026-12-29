// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '../../ui/Button'
import type { PanelHost } from '../kit/host'
import type { ActionResult } from '../kit/types'
import { PanelState } from '../kit/PanelState'
import { TicketSymbol } from './TicketSymbol'

// 下单面板在 A 股品种上的空态：A 股不走手动下单（下单入口只有打板面板，草稿经人确认才进本机模拟账户），
// 所以除了「选择品种」「开始回放」，再给一条去处——「去打板」，并写一句那里能做什么（用户 2026-12-27：周一开盘要用）。

/** 打开打板面板：已有就切过去，没有就加到当前窗格（host.showPanel 的行为）。 */
export const openLimitUp = (host: Pick<PanelHost, 'showPanel'>) => host.showPanel('limitUpOrders')

/** 去打板没成时写在按钮下面的话（showPanel 的失败原因，已经写明怎么办）；成了是 null。 */
export const dabanNote = (result: ActionResult): string | null => (result.ok ? null : result.message)

export function AshareTicketEmpty({
  symbol,
  replaying,
  onSelect,
  onReplay,
  onDaban,
}: {
  symbol: string | null
  replaying: boolean
  onSelect: () => void
  onReplay: () => void
  onDaban: () => ActionResult
}) {
  const { t } = useLingui()
  const [note, setNote] = useState<string | null>(null)
  return (
    <PanelState
      title={t`A 股暂不支持手动交易`}
      actions={
        <>
          <Button onClick={() => setNote(dabanNote(onDaban()))}>{t`去打板`}</Button>
          <Button onClick={onSelect}>{t`选择品种`}</Button>
          {!replaying && <Button onClick={onReplay}>{t`开始回放`}</Button>}
        </>
      }
    >
      <TicketSymbol symbol={symbol} />
      <p>{t`打板面板按选票规则出草稿单，你点确认才下到本机模拟账户。`}</p>
      {note && <p role="status">{note}</p>}
    </PanelState>
  )
}
