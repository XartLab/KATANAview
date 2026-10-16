import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { dec } from '../../ledger/num'
import type { Order } from '../../ledger/types'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import type { PanelDialogProps } from '../kit/types'
import { FormMessage } from '../ledger-tables/FormMessage'
import { instrumentCode, readAccounts, readLiveOrders } from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { Checkbox } from '../../ui/Checkbox'
import { TextInput } from '../../ui/TextInput'
import {
  ACTION_NAME,
  asCloseRequest,
  partialError,
  planClose,
  runClose,
  runPartial,
  type CloseRequest,
  type PlannedLeg,
} from './position-close'

// 平仓、反手、全平的确认框（默认弹；设置 › 交易 › 一键交易打开后不弹，直接下）。
// 版式照 2026-10-17 TradingView Paper Trading 实测：平仓框 = 一行持仓摘要 +「部分平仓」勾选，按钮取消 / 平仓；
// 反手框 = 一句确认，按钮取消 / 反手。文字是中文译法，TradingView 的原文是 Close position / Partial close / Reverse … position?。
// 全平和分组行平仓一次平好几条：每条写清楚账户、品种、方向、数量，和会一起撤掉的挂单；平不了的单独列出来说原因。
// 部分平仓只开放单条（多条各填各的数量没有意义）。下单只经 Execution Gateway（锁、校验都在那里），这里不写台账。

const side = (plan: PlannedLeg) => (plan.side === 'buy' ? '买入' : '卖出')
const direction = (plan: PlannedLeg) => (dec(plan.leg.qty).gt(0) ? '多' : '空')

function liveCount(orders: readonly Order[], plan: PlannedLeg): number {
  return orders.filter((order) => order.accountId === plan.leg.accountId && order.instrument === plan.leg.instrument)
    .length
}

export function CloseDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const request = asCloseRequest(params)
  const title = request
    ? request.legs.length > 1
      ? `${ACTION_NAME[request.action]}（${request.legs.length} 条）`
      : request.action === 'reverse'
        ? `反手 ${instrumentCode(request.legs[0].instrument)} 的仓位？`
        : ACTION_NAME[request.action]
    : '平仓'
  return (
    <ConsoleDialog
      open={open && request !== null}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={title}
      description={request?.action === 'reverse' ? '反手：平掉现有仓位，再反向开同样多。' : '按市价平掉下面的仓位。'}
      width={520}
      className="kc-lt-dialog"
    >
      {request && <CloseForm ctx={ctx} request={request} onClose={onClose} />}
    </ConsoleDialog>
  )
}

function CloseForm({
  request,
  onClose,
}: Pick<PanelDialogProps, 'ctx'> & { request: CloseRequest; onClose: () => void }) {
  const host = usePanelHost()
  const accounts = useLedgerRead(readAccounts)
  const orders = useLedgerRead(readLiveOrders)
  const locked = useSelector(host.execution.store, (state) => state.locked)
  useSelector(host.execution.store, (state) => state.version)
  const live = { accountId: host.execution.replayAccount()?.id ?? null }
  const plans = useMemo(
    () => planClose(request.legs, request.action, new Map(accounts.map((account) => [account.id, account])), live),
    // 回放账户开着还是结束了是读 Gateway 的现状；跟着台账与 Gateway 的版本重算。
    // oxlint-disable-next-line react/exhaustive-deps
    [request, accounts, live.accountId],
  )
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  const sendable = plans.filter((plan) => plan.route === 'gateway')
  const skipped = plans.filter((plan) => plan.route !== 'gateway')

  const single = sendable.length === 1 && plans.length === 1 ? sendable[0] : null
  const [partial, setPartial] = useState(false)
  const [qty, setQty] = useState('')
  const problem = single && partial ? partialError(single.leg.qty, qty) : null

  const confirm = () => {
    const result =
      single && partial
        ? runPartial(host.execution, single, qty)
        : runClose(host.execution, request.action, plans).result
    if (result.ok) onClose()
    else setMessage({ text: result.message, bad: true })
  }
  const label = request.action === 'reverse' ? '反手' : sendable.length > 1 ? `全部平仓（${sendable.length}）` : '平仓'
  if (request.action === 'reverse' && single) {
    return (
      <>
        <div className="k-dlg-body kc-lt-form">
          <p>
            确定要反手 {single.accountName} 的 {instrumentCode(single.leg.instrument)}{' '}
            仓位吗（会先撤掉这个品种的挂单）？
          </p>
          {locked && <p className="kc-lt-hint is-warn">交易已锁定：先在顶栏解锁。</p>}
          <FormMessage text={message?.text ?? null} bad={message?.bad} />
        </div>
        <footer className="k-dlg-foot">
          <Button onClick={onClose}>取消</Button>
          <span className="k-spacer" />
          <Button variant="danger" disabled={locked} onClick={confirm}>
            {label}
          </Button>
        </footer>
      </>
    )
  }
  return (
    <>
      <div className="k-dlg-body kc-lt-form">
        <ul className="kc-pb-plan" aria-label="要平的仓位">
          {sendable.map((plan) => {
            const cancels = liveCount(orders, plan)
            return (
              <li key={`${plan.leg.accountId}${plan.leg.instrument}${plan.leg.leg}`}>
                <b>{plan.accountName}</b> · {instrumentCode(plan.leg.instrument)} · {direction(plan)}{' '}
                {dec(plan.leg.qty).abs().toFixed()} → 市价{side(plan)} {plan.qty}
                {cancels > 0 && <span className="kc-pb-plan-cancel">，同时撤 {cancels} 张挂单</span>}
              </li>
            )
          })}
        </ul>
        {skipped.length > 0 && (
          <>
            <p className="kc-lt-hint is-warn">下面 {skipped.length} 条这次不会平：</p>
            <ul className="kc-pb-plan is-skipped" aria-label="不会平的仓位">
              {skipped.map((plan) => (
                <li key={`${plan.leg.accountId}${plan.leg.instrument}${plan.leg.leg}`}>
                  <b>{plan.accountName}</b> · {instrumentCode(plan.leg.instrument)} ·{' '}
                  {plan.route === 'ledger' ? '手工 / 导入账户不下单，到仓位表里逐条点平仓补录成交' : plan.reason}
                </li>
              ))}
            </ul>
          </>
        )}
        {single && (
          <div className="kc-pb-partial">
            <Checkbox checked={partial} onChange={setPartial}>
              部分平仓
            </Checkbox>
            {partial && (
              <TextInput
                size="sm"
                inputMode="decimal"
                aria-label="平仓数量"
                aria-invalid={problem !== null}
                placeholder={`数量，小于 ${dec(single.leg.qty).abs().toFixed()}`}
                value={qty}
                onChange={(event) => setQty(event.target.value)}
              />
            )}
          </div>
        )}
        {problem && qty !== '' && <p className="kc-lt-hint is-warn">{problem}</p>}
        {locked && <p className="kc-lt-hint is-warn">交易已锁定：先在顶栏解锁。</p>}
        <FormMessage text={message?.text ?? null} bad={message?.bad} />
      </div>
      <footer className="k-dlg-foot">
        <Button onClick={onClose}>取消</Button>
        <span className="k-spacer" />
        <Button
          variant="danger"
          disabled={locked || sendable.length === 0 || (single !== null && partial && problem !== null)}
          onClick={confirm}
        >
          {label}
        </Button>
      </footer>
    </>
  )
}
