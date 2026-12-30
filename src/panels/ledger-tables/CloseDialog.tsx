// SPDX-License-Identifier: AGPL-3.0-only
import { stoppedText } from './position-risk'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { formatAvgPrice, formatMoneyAmount, formatQty, dec, type Account } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { closeConfirmBlocked } from './spot-sellable'
import { FormMessage } from './FormMessage'
import { instrumentCode, readAccounts, readSummaries } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import { useMarginViews } from './use-margin-account'
import { modeName } from './position-book'
import { CloseOrders } from './CloseOrders'
import { providerName } from '../../connections/connect/connection'
import { SpotSaleFields } from './SpotSaleFields'
import { useSpotSale } from './use-spot-sale'
import {
  asCloseRequest,
  askedAgain,
  partialError,
  planClose,
  runClose,
  runPartial,
  untouchedText,
  withPreview,
  type CloseRequest,
  type PlannedLeg,
} from './position-close'

// 平仓、反手、全平的确认框（名义价值超过「超过这个名义价值要确认」才弹，门槛空着不弹，直接下）。
// 版式照 2026-10-17 TradingView Paper Trading 实测：平仓框 = 一行持仓摘要 +「部分平仓」勾选，右下角取消 / 平仓；
// 反手框 = 一句确认，右下角取消 / 反手。文字是中文译法，TradingView 的原文是 Close position / Partial close / Reverse … position?，措辞待核对。
// 摘要三行：「品种 · 多 1 @ 均价」、灰字账户名、灰字估算盈亏（用实时价算的，写明估算），下面列会撤的挂单。
// 全平和分组行平仓一次平好几条，标题写实际会平的数量；平不了的（手工 / 导入账户、已结束的回放）单独用灰字说明白。
// 部分平仓只开放单条（多条各填各的数量没有意义）。下单只经 Execution Gateway（锁、校验都在那里），这里不写台账。

const side = (plan: PlannedLeg) => (plan.side === 'buy' ? t`买入` : t`卖出`)
const direction = (plan: PlannedLeg) =>
  (plan.leg.mode ? `${modeName(plan.leg.mode)} ` : '') + (dec(plan.leg.qty).gt(0) ? t`多` : t`空`)
/** 这一份的数量；合约面值没读到的是张数。 */
const sized = (plan: PlannedLeg, qty: string, places: number | null) =>
  plan.leg.contracts ? t`${dec(qty).abs().toFixed()} 张` : formatQty(dec(qty).abs().toFixed(), places)
const keyOf = ({ leg }: PlannedLeg) => [leg.accountId, leg.instrument, leg.leg, leg.mode ?? ''].join('\u0000')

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
  const summaries = useLedgerRead(readSummaries)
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
  // 确认的工夫仓位变了：换成现在的数，再让人点一次
  const [legs, setLegs] = useState(request.legs)
  // 摘要里的浮动盈亏读服务的快照（client.positions）：确认框开着就一直看着
  useMarginViews(
    host.execution,
    accounts.filter((account) => legs.some((leg) => leg.accountId === account.id)),
    summaries,
  )
  const plans = useMemo(
    () => planClose(legs, request.action, accountMap, live),
    // 回放账户开着还是结束了是读 Gateway 的现状；跟着台账与 Gateway 的版本重算。
    // oxlint-disable-next-line react/exhaustive-deps
    [legs, request.action, accountMap, live.accountId],
  )
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const sendable = plans.filter((plan) => plan.route === 'gateway')
  const skipped = plans.filter((plan) => plan.route !== 'gateway')
  const single = sendable.length === 1 && plans.length === 1 ? sendable[0] : null
  const sale = useSpotSale(
    host.execution,
    single?.spot ? { accountId: single.leg.accountId, instrument: single.leg.instrument } : null,
  )
  // 平多少、撤哪几张都由服务读了交易所再说，框里只照着写；读不到也能平，写明没读到
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    let gone = false
    const wanted = sendable.filter((plan) => !plan.spot).map((plan) => plan.leg)
    void withPreview(host.execution, wanted).then((fresh) => {
      if (gone) return
      setLegs((now) => now.map((leg) => fresh[wanted.indexOf(leg)] ?? leg))
      setAsked(true)
    })
    return () => {
      gone = true
    }
    // 只在打开时问一次；确认时变了，服务的回答里带着新的
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])
  const [sent, setSent] = useState(false)
  const [partial, setPartial] = useState(false)
  const [qty, setQty] = useState('')
  const problem = single && partial ? partialError(single.leg.qty, qty) : null
  const reverse = request.action === 'reverse'

  // 命令发给服务、等回答：这期间确认按钮置灰，免得连点发两遍
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    if (blocked) return
    const error = beforeConfirm?.()
    if (error) return setMessage({ text: error, bad: true })
    const locked = single && !reverse ? closeConfirmBlocked(host, single.leg, partial) : null
    if (locked) return setMessage({ text: locked, bad: true })
    setBusy(true)
    try {
      const result = single?.spot
        ? await sale.sell()
        : single && partial
          ? await runPartial(host.execution, single, qty)
          : (await runClose(host.execution, request.action, plans)).result
      const again = askedAgain(
        plans.map((plan) => plan.leg),
        result,
      )
      if (again) setLegs(again)
      // 发出去了、但本机没记下来：不能一关了之
      if (result.ok && (result.unrecorded || result.leftover)) setSent(true)
      else if (result.ok) return onClose()
      setMessage({ text: result.message ?? '', bad: !result.ok })
    } finally {
      setBusy(false)
    }
  }

  const title = reverse
    ? single
      ? t`反手 ${instrumentCode(single.leg.instrument)} 的仓位？`
      : t`反手`
    : legs.length > 1
      ? t`${plural(sendable.length, { other: '平仓 # 个仓位' })}`
      : t`平仓`
  const label = reverse ? t`反手` : t`平仓`
  const blocked =
    busy ||
    !connected ||
    !asked ||
    sendable.length === 0 ||
    (single !== null && partial && problem !== null) ||
    (single?.spot === true && !sale.ready)

  /** 这一条会撤的挂单。 */
  const cancels = (plan: PlannedLeg) => {
    if (plan.spot) return null
    const { orders, unread } = plan.leg
    if (!asked) return <span className="kc-pb-plan-sub">{t`正在核对会撤哪几张挂单…`}</span>
    return (
      <>
        {orders && orders.length > 0 && (
          <>
            <span className="kc-pb-plan-sub">
              {orders.some((order) => order.type === 'stop')
                ? t`${plural(orders.length, { other: '会撤掉 # 张挂单，止盈止损等平掉了再撤：' })}`
                : t`${plural(orders.length, { other: '会撤掉 # 张挂单：' })}`}
            </span>
            <CloseOrders orders={orders} instrument={plan.leg.instrument} label={t`会撤的挂单`} />
          </>
        )}
        {unread && <span className="kc-pb-plan-sub">{t`挂单没读全，可能还有没列出来的；平仓照发。`}</span>}
      </>
    )
  }

  /** 一条仓位的三行摘要。 */
  const summary = (plan: PlannedLeg) => {
    const position = host.execution
      .positions(plan.leg.accountId)
      .find((row) => row.instrument === plan.leg.instrument && row.leg === plan.leg.leg && row.mode === plan.leg.mode)
    const { price: pricePlaces, qty: qtyPlaces } = places(plan.leg.instrument)
    const pnl = position?.unrealized ?? null
    const pnlNumber = pnl ? dec(pnl.amount) : null
    return (
      <li key={keyOf(plan)} className="kc-pb-plan-item">
        <span className="kc-pb-plan-main">
          {instrumentCode(plan.leg.instrument)} · {direction(plan)} {sized(plan, plan.leg.qty, qtyPlaces)}
          {position?.avgPrice ? ` @ ${formatAvgPrice(position.avgPrice, pricePlaces)}` : ''}
        </span>
        <span className="kc-pb-plan-sub">{plan.accountName}</span>
        {pnl && pnlNumber && (
          <span className="kc-pb-plan-sub">
            {t`约 ${pnlNumber.gt(0) ? '+' : pnlNumber.lt(0) ? '−' : ''}${formatMoneyAmount(pnlNumber.abs().toFixed(), pnl.currency)} ${pnl.currency}（估算）`}
            {position?.stoppedAt != null && ` · ${stoppedText(position.stoppedAt)}`}
          </span>
        )}
        {!partial && cancels(plan)}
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
            {t`确定要反手 ${single.accountName} 的 ${instrumentCode(single.leg.instrument)} ${direction(single)} ${sized(single, single.leg.qty, places(single.leg.instrument).qty)} 吗？`}
          </p>
        )}
        {!(reverse && single) && sendable.length > 0 && (
          <ul className="kc-pb-plan" aria-label={t`要平的仓位`}>
            {sendable.map(summary)}
          </ul>
        )}
        {reverse && single && (
          <p className="kc-pb-plan-sub">
            {t`平掉现有仓位，再反向开同样多（市价${side(single)} ${sized(single, single.qty, places(single.leg.instrument).qty)}）。`}
          </p>
        )}
        {reverse && single && cancels(single)}
        {single?.spot && (
          <SpotSaleFields
            sale={sale}
            instrument={single.leg.instrument}
            exchange={providerName(accountMap.get(single.leg.accountId)?.external?.provider ?? '')}
          />
        )}
        {single && !reverse && !single.spot && !single.leg.contracts && (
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
            <p className="kc-pb-plan-sub">{untouchedText(skipped) || t`这次不会平：`}</p>
            <ul className="kc-pb-plan is-skipped">
              {skipped.map((plan) => (
                <li key={keyOf(plan)} className="kc-pb-plan-sub">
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
        {!sent && (
          <Button variant="primary" disabled={blocked} onClick={confirm}>
            {label}
          </Button>
        )}
      </footer>
    </ConsoleDialog>
  )
}
