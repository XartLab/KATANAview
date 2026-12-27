// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'

// 下单面板在 A 股品种上的空态：A 股不走手动下单（下单入口只有打板面板，草稿经人确认才进本机模拟账户），
// 所以除了「选择品种」「开始回放」，再给一条去处——「去打板」，并写一句那里能做什么（用户 2026-12-27：周一开盘要用）。

/** 打开打板面板：已有就切过去，没有就加到当前窗格（host.showPanel 的行为）。 */
export const openLimitUp = (host: Pick<PanelHost, 'showPanel'>) => host.showPanel('limitUpOrders')

export function AshareTicketEmpty({
  replaying,
  onSelect,
  onReplay,
  onDaban,
}: {
  replaying: boolean
  onSelect: () => void
  onReplay: () => void
  onDaban: () => void
}) {
  const { t } = useLingui()
  return (
    <PanelState
      title={t`A 股暂不支持手动交易`}
      actions={
        <>
          <Button onClick={onDaban}>{t`去打板`}</Button>
          <Button onClick={onSelect}>{t`选择品种`}</Button>
          {!replaying && <Button onClick={onReplay}>{t`开始回放`}</Button>}
        </>
      }
    >
      <p>{t`打板面板按选票规则出草稿单，你点确认才下到本机模拟账户。`}</p>
    </PanelState>
  )
}
