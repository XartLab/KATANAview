// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { formatAvgPrice, formatMoneyAmount, formatQty, dec, type Account, type Order } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { FormMessage } from './FormMessage'
import { instrumentCode, readAccounts, readLiveOrders } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import {
  asCloseRequest,
  partialError,
  planClose,
  runClose,
  runPartial,
  type CloseRequest,
  type PlannedLeg,
} from './position-close'

// 平仓、反手、全平的确认框（名义价值超过「超过这个名义价值要确认」才弹，门槛空着不弹，直接下）。
// 版式照 2026-10-17 TradingView Paper Trading 实测：平仓框 = 一行持仓摘要 +「部分平仓」勾选，右下角取消 / 平仓；
// 反手框 = 一句确认，右下角取消 / 反手。文字是中文译法，TradingView 的原文是 Close position / Partial close / Reverse … position?，措辞待核对。
// 摘要三行：「品种 · 多 1 @ 均价」、灰字账户名（有挂单会一起撤的写在后面）、灰字估算盈亏（用实时价算的，写明估算）。
// 全平和分组行平仓一次平好几条，标题写实际会平的数量；平不了的（手工 / 导入账户、已结束的回放）单独用灰字说明白。
// 部分平仓只开放单条（多条各填各的数量没有意义）。下单只经 Execution Gateway（锁、校验都在那里），这里不写台账。

const side = (plan: PlannedLeg) => (plan.side === 'buy' ? t`买入` : t`卖出`)
const direction = (plan: PlannedLeg) => (dec(plan.leg.qty).gt(0) ? t`多` : t`空`)

function liveCount(orders: readonly Order[], plan: PlannedLeg): number {
  return orders.filter((order) => order.accountId === plan.leg.accountId && order.instrument === plan.leg.instrument)
    .length
}

/** 平不了的一条，用一句人话说为什么、该怎么办。 */
function skippedText(plan: PlannedLeg, source: string | undefined): string {
  if (plan.route === 'ledger')
    return source === 'import'
      ? t`${plan.accountName}是导入的账户，不能下单，请在它那一行单独记一笔平仓。`
      : t`${plan.accountName}是手工记账的账户，不能下单，请在它那一行单独记一笔平仓。`
  return t`${plan.accountName}：${plan.reason}`
}

export function CloseDialog({
  onClose,
  params,
  beforeConfirm,
}: PanelDialogProps & { beforeConfirm?: () => string | null }) {
  const request = asCloseRequest(params)
  return request ? <CloseConfirm request={request} onClose={onClose} beforeConfirm={beforeConfirm} /> : null
}

function CloseConfirm({
  request,
  onClose,
  beforeConfirm,
}: {
  request: CloseRequest
  onClose: () => void
  beforeConfirm?: () => string | null
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const orders = useLedgerRead(readLiveOrders)
  const places = useInstrumentPlaces()
  const locked = useSelector(host.execution.store, (state) => state.locked)
  const connected = useSelector(host.execution.store, (state) => state.connected)
  useSelector(host.execution.store, (state) => state.quoteVersion)
  useSelector(host.execution.store, (state) => state.version)
  const live = {
    accountId: host.execution.replayAccount()?.id ?? null,
    tradable: (account: Account) => host.execution.tradable(account),
  }
  const accountMap = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts])
  const plans = useMemo(
    () => planClose(request.legs, request.action, accountMap, live),
    // 回放账户开着还是结束了是读 Gateway 的现状；跟着台账与 Gateway 的版本重算。
    // oxlint-disable-next-line react/exhaustive-deps
    [request, accountMap, live.accountId],
  )
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const sendable = plans.filter((plan) => plan.route === 'gateway')
  const skipped = plans.filter((plan) => plan.route !== 'gateway')
  const single = sendable.length === 1 && plans.length === 1 ? sendable[0] : null
  const [partial, setPartial] = useState(false)
  const [qty, setQty] = useState('')
  const problem = single && partial ? partialError(single.leg.qty, qty) : null
  const reverse = request.action === 'reverse'

  // 命令发给服务、等回答：这期间确认按钮置灰，免得连点发两遍
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const confirm = async () => {
    if (blocked) return
    const error = beforeConfirm?.()
    if (error) return setMessage({ text: error, bad: true })
    setBusy(true)
    try {
      const result =
        single && partial
          ? await runPartial(host.execution, single, qty)
          : (await runClose(host.execution, request.action, plans)).result
      if (!result.ok) return setMessage({ text: result.message, bad: true })
      if (result.notice === undefined) return onClose()
      // 发出去了，还有一句要看：留着框，不能再点一次
      setSent(true)
      setMessage({ text: result.notice, bad: false })
    } finally {
      setBusy(false)
    }
  }

  const title = reverse
    ? single
      ? t`反手 ${instrumentCode(single.leg.instrument)} 的仓位？`
      : t`反手`
    : request.legs.length > 1
      ? t`${plural(sendable.length, { other: '平仓 # 个仓位' })}`
      : t`平仓`
  const label = reverse ? t`反手` : t`平仓`
  const blocked =
    busy || sent || !connected || sendable.length === 0 || (single !== null && partial && problem !== null)

  /** 一条仓位的三行摘要。 */
  const summary = (plan: PlannedLeg) => {
    const position = host.execution.positions(plan.leg.accountId).find((row) => row.instrument === plan.leg.instrument)
    const { price: pricePlaces, qty: qtyPlaces } = places(plan.leg.instrument)
    const cancels = liveCount(orders, plan)
    const pnl = position?.unrealized ?? null
    const pnlNumber = pnl ? dec(pnl.amount) : null
    return (
      <li key={`${plan.leg.accountId}\u0000${plan.leg.instrument}\u0000${plan.leg.leg}`} className="kc-pb-plan-item">
        <span className="kc-pb-plan-main">
          {instrumentCode(plan.leg.instrument)} · {direction(plan)}{' '}
          {formatQty(dec(plan.leg.qty).abs().toFixed(), qtyPlaces)}
          {position?.avgPrice ? ` @ ${formatAvgPrice(position.avgPrice, pricePlaces)}` : ''}
        </span>
        <span className="kc-pb-plan-sub">
          {plan.accountName}
          {!reverse && !partial && cancels > 0 ? t` · ${plural(cancels, { other: '同时撤 # 张挂单' })}` : ''}
        </span>
        {pnl && pnlNumber && (
          <span className="kc-pb-plan-sub">
            {t`约 ${pnlNumber.gt(0) ? '+' : pnlNumber.lt(0) ? '−' : ''}${formatMoneyAmount(pnlNumber.abs().toFixed(), pnl.currency)} ${pnl.currency}（估算）`}
          </span>
        )}
      </li>
    )
  }

  return (
    <ConsoleDialog
      open
      plain
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={
        reverse
          ? t({ message: '反手：平掉现有仓位，再反向开同样多。', context: 'tooltip' })
          : t({ message: '按市价平掉下面的仓位。', context: 'tooltip' })
      }
      width={400}
      className="kc-lt-dialog"
    >
      <div className="k-dlg-body kc-pb-confirm">
        {reverse && single && (
          <p className="kc-pb-sentence">
            {t`确定要反手 ${single.accountName} 的 ${instrumentCode(single.leg.instrument)} 仓位吗？`}
          </p>
        )}
        {!(reverse && single) && sendable.length > 0 && (
          <ul className="kc-pb-plan" aria-label={t`要平的仓位`}>
            {sendable.map(summary)}
          </ul>
        )}
        {reverse && single && (
          <p className="kc-pb-plan-sub">
            {t`平掉现有仓位，再反向开同样多（市价${side(single)} ${formatQty(single.qty, places(single.leg.instrument).qty)}），先撤掉这个品种的挂单。`}
          </p>
        )}
        {single && !reverse && (
          <div className="kc-pb-partial">
            <Checkbox checked={partial} onChange={setPartial}>
              {t`部分平仓`}
            </Checkbox>
            {partial && (
              <TextInput
                size="sm"
                inputMode="decimal"
                aria-label={t`平仓数量`}
                aria-invalid={problem !== null}
                placeholder={t`数量，小于 ${formatQty(dec(single.leg.qty).abs().toFixed(), places(single.leg.instrument).qty)}`}
                value={qty}
                onChange={(event) => setQty(event.target.value)}
              />
            )}
          </div>
        )}
        {problem && qty !== '' && <p className="kc-pb-plan-sub">{problem}</p>}
        {skipped.length > 0 && (
          <div className="kc-pb-skipped" aria-label={t`不会平的仓位`} role="group">
            <p className="kc-pb-plan-sub">{t`这次不会平：`}</p>
            <ul className="kc-pb-plan is-skipped">
              {skipped.map((plan) => (
                <li
                  key={`${plan.leg.accountId}\u0000${plan.leg.instrument}\u0000${plan.leg.leg}`}
                  className="kc-pb-plan-sub"
                >
                  {skippedText(plan, accountMap.get(plan.leg.accountId)?.source)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {locked && (
          <p className="kc-pb-plan-sub">
            {reverse ? t`交易已锁定：反手会增加敞口，会被拒；先在顶栏解锁。` : t`交易已锁定：平仓、减仓照常放行。`}
          </p>
        )}
        {message && <FormMessage text={message.text} bad={message.bad} />}
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>{sent ? t`关闭` : t`取消`}</Button>
        <Button variant="primary" disabled={blocked} onClick={confirm}>
          {label}
        </Button>
      </footer>
    </ConsoleDialog>
  )
}
