// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineInstanceCommand, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { type EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { type EngineGuardMode, type EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { useMemo, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { InstanceBudgetForm } from './InstanceBudgetForm'
import { InstanceParamsForm } from './InstanceParamsForm'
import { RejectedOrders } from './RejectedOrders'
import {
  budgetSummary,
  guardHint,
  effectiveState,
  instanceActionName,
  instanceActions,
  instanceCommandHint,
  instanceLed,
  instanceRows,
  instanceStateName,
  attachStageName,
  isLiveExec,
  minutesUntil,
  pnlTone,
  type InstanceRow,
} from './run-center-model'

// 实例列表（#1478，ADR 0042）：一行一个实例，列是策略（名字加版本）、账户（带实盘或模拟牌）、品种、状态灯、操作。
// 按钮只给当下合法的那几个（迁移表在 run-center-model 的 instanceActions）。暂停、只停开仓、停止点了弹一个能不填的原因框（不是确认：减风险的永远发得出去）；
// 恢复要确认，框里写明账户和是否实盘，交易锁锁着时按钮灰着。「参数」在行内展开成表单。
// 今日盈亏与成交笔数是引擎算的（UTC 日，今天的成交；k-atana snapshot._today）。点一行选中这个实例，下面的计划、订单、成交、仓位只看它；再点一次回到全部。

type Dialog = { command: EngineInstanceCommand; row: InstanceRow }

export function InstancesView({
  snapshot,
  store,
  locked,
  budgets,
  guards,
  rejects,
  now,
  selected,
  onSelect,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  /** 选中的实例（下面几块只看它）；null 是全部。 */
  selected: string | null
  onSelect: (id: string | null) => void
  /** 服务存的各实例额度、回撤和风控暂停（engine.watch 的 view.budgets）。 */
  budgets: Record<string, EngineBudgetState>
  /** 各账户怎么守额度（engine.watch 的 view.accountGuards）。 */
  guards: Record<string, EngineGuardMode>
  /** 最近被网关拒的引擎下单（view.orderRejects），新的在前。 */
  rejects: EngineOrderRejectRecord[]
  now: number
  /** 全局交易锁锁着：恢复是加风险的，锁着时不让恢复。 */
  locked: boolean
}) {
  const { t } = useLingui()
  const rows = instanceRows(snapshot)
  const live = isLiveExec(snapshot.engine.exec)
  const [open, setOpen] = useState<{ id: string; kind: 'params' | 'budget' } | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const expanded = useMemo(() => new Set(open ? [open.id] : []), [open])
  // 打开面板时已有的实例；之后出现的（刚挂上的）进场时滑入一下，告诉人「挂上了」
  const [initial] = useState(() => new Set(snapshot.instances.map((item) => item.id)))
  const toggle = (id: string, kind: 'params' | 'budget') =>
    setOpen(open?.id === id && open.kind === kind ? null : { id, kind })
  const columns: GridColumn<InstanceRow>[] = [
    {
      id: 'strategy',
      type: 'custom',
      text: (row) => `${row.name} ${row.version} ${row.instance.id}`,
      cell: (row) => (
        <div>
          <strong>{row.name}</strong> <span className="kc-run-strategy-id">{row.version}</span>
          <div className="kc-run-strategy-id">{row.instance.id}</div>
        </div>
      ),
    },
    {
      id: 'account',
      type: 'custom',
      text: (row) => row.instance.account,
      cell: (row) => (
        <div>
          {row.instance.account}{' '}
          <span className={`kc-run-exec${live ? ' is-live' : ''}`}>{live ? t`实盘` : t`模拟`}</span>
        </div>
      ),
    },
    { id: 'symbols', text: (row) => row.instance.symbols.join(' / ') },
    {
      id: 'state',
      type: 'custom',
      text: (row) => instanceStateName(effectiveState(row.instance, budgets[row.instance.id])),
      cell: (row) => {
        const stateText = instanceStateName(effectiveState(row.instance, budgets[row.instance.id]))
        return (
          <span className="kc-run-instance-state">
            <Led
              state={instanceLed(effectiveState(row.instance, budgets[row.instance.id]))}
              label={t`状态：${stateText}`}
            />
            {stateText}
            {row.instance.state === 'attaching' && row.instance.attachStage && (
              <span className="kc-run-note-inline">{attachStageName(row.instance.attachStage)}</span>
            )}
            {row.instance.reason && (row.instance.state === 'failed' || row.instance.state === 'cancelled') && (
              <span className="kc-run-note-inline is-warn">{row.instance.reason}</span>
            )}
          </span>
        )
      },
    },
    {
      id: 'pnl',
      type: 'custom',
      text: (row) => row.instance.pnlToday ?? '',
      cell: (row) => {
        const tone = pnlTone(row.instance.pnlToday)
        return <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{row.instance.pnlToday ?? DASH}</span>
      },
    },
    {
      id: 'fills',
      type: 'custom',
      text: (row) => String(row.instance.fillsToday ?? ''),
      cell: (row) => <FillCount count={row.instance.fillsToday} />,
    },
    {
      id: 'budget',
      type: 'custom',
      text: (row) => budgetSummary(budgets[row.instance.id]?.budget ?? null),
      cell: (row) => {
        const { instance } = row
        const budget = budgets[instance.id]
        return (
          <div className="kc-run-budget-cell">
            <div>{budgetSummary(budget?.budget ?? null)}</div>
            {budget?.drawdown != null && <div>{t`当前回撤 ${budget.drawdown}`}</div>}
            {budget?.pending && (
              <div className="kc-run-note-inline is-warn">
                {now < budget.pending.confirmableAt
                  ? t`放宽待生效：${minutesUntil(budget.pending.confirmableAt, now)} 分钟后生效`
                  : t`放宽冷却已到，等你确认`}
              </div>
            )}
            <div className="kc-run-budget-hint">{guardHint(guards[instance.account])}</div>
          </div>
        )
      },
    },
    {
      id: 'actions',
      type: 'custom',
      cell: (row) => {
        const { instance } = row
        const state = effectiveState(instance, budgets[instance.id])
        return (
          // 行上的按钮不算点这一行：不然点完「暂停」再点「恢复」会把刚选中的实例又取消掉
          <span className="kc-run-actions" onClick={(event) => event.stopPropagation()}>
            {instanceActions(state).map((command) => {
              const blocked = command === 'resume' && locked
              const name = instanceActionName(command)
              return (
                <span key={command} title={blocked ? t`交易锁锁着` : undefined}>
                  <Button
                    size="sm"
                    variant={command === 'stop' ? 'danger' : undefined}
                    disabled={blocked}
                    aria-label={t`${name} ${instance.id}`}
                    onClick={() => {
                      setNotice(null)
                      setDialog({ command, row })
                    }}
                  >
                    {name}
                  </Button>
                </span>
              )
            })}
            <Button
              size="sm"
              aria-expanded={open?.id === instance.id && open.kind === 'params'}
              aria-label={t`参数 ${instance.id}`}
              onClick={() => toggle(instance.id, 'params')}
            >
              {t`参数`}
            </Button>
            <Button
              size="sm"
              aria-expanded={open?.id === instance.id && open.kind === 'budget'}
              aria-label={t`额度 ${instance.id}`}
              onClick={() => toggle(instance.id, 'budget')}
            >
              {t`额度`}
            </Button>
          </span>
        )
      },
    },
  ]
  const layout: GridColumnLayout[] = [
    { id: 'strategy', label: t`策略`, width: 180, visible: true },
    { id: 'state', label: t`状态`, width: 90, visible: true },
    { id: 'pnl', label: t`今日盈亏`, width: 90, visible: true, align: 'end' },
    { id: 'fills', label: t`今日成交`, width: 72, visible: true, align: 'end' },
    { id: 'actions', label: t`操作`, width: 260, visible: true },
    { id: 'account', label: t`账户`, width: 130, visible: true },
    { id: 'symbols', label: t`品种`, width: 130, visible: true },
    { id: 'budget', label: t`额度`, width: 240, visible: true },
  ]

  return (
    <section aria-label={t`实例`}>
      <h4 className="kc-run-title">
        {t`实例`} <span>{t`${rows.length} 个实例`}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="kc-run-empty">{t`引擎里没有实例`}</p>
      ) : (
        <DataGrid
          key={selected ?? ''}
          columns={columns}
          layout={layout}
          rows={rows}
          rowId={(row) => row.instance.id}
          label={t`实例`}
          rowProps={(row) => ({
            'data-instance': row.instance.id,
            ...(initial.has(row.instance.id) ? {} : { 'data-new': '' }),
          })}
          renderSubRow={(row) => (
            <div className="kc-run-params-pane">
              {open?.id === row.instance.id && open.kind === 'budget' ? (
                <InstanceBudgetForm
                  row={row}
                  state={budgets[row.instance.id]}
                  now={now}
                  store={store}
                  guard={guards[row.instance.account]}
                />
              ) : (
                <InstanceParamsForm row={row} live={live} store={store} />
              )}
            </div>
          )}
          expanded={expanded}
          onExpandedChange={(id, next) => setOpen(next ? { id, kind: open?.id === id ? open.kind : 'params' } : null)}
          density="relaxed"
          restoreRow={selected}
          onOpen={(row) => onSelect(row.instance.id === selected ? null : row.instance.id)}
          autoRowHeight
          ruled
          stretch
          fit
          classNames={{ root: 'kc-run-grid', cell: 'kc-run-cell', subrow: 'kc-run-params-row' }}
          collapseColumns={false}
        />
      )}
      <RejectedOrders rejects={rejects} />
      {notice && (
        <p className="kc-run-note is-warn" role="alert">
          {notice}
        </p>
      )}
      <CommandDialog
        dialog={dialog}
        live={live}
        budgets={budgets}
        onClose={() => setDialog(null)}
        onSend={async (command, id, reason) => {
          setDialog(null)
          const result = await store.instance(command, id, reason)
          if (!result.ok) {
            const name = instanceActionName(command)
            const message = result.message
            setNotice(t`${name} ${id} 没成功：${message}`)
          }
        }}
      />
    </section>
  )
}

function CommandDialog({
  dialog,
  live,
  budgets,
  onClose,
  onSend,
}: {
  dialog: Dialog | null
  live: boolean
  budgets: Record<string, EngineBudgetState>
  onClose: () => void
  onSend: (command: EngineInstanceCommand, id: string, reason: string) => void
}) {
  const { t } = useLingui()
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState<Dialog | null>(null)
  // 每次打开都从空的原因起步（上一次的不带过来）：由 props 推导的状态在渲染时调整。
  if (dialog && dialog !== shown) {
    setShown(dialog)
    setReason('')
  }
  const current = dialog ?? shown
  if (!current) return null
  const { command, row } = current
  const id = row.instance.id
  const name = instanceActionName(command)
  const send = () => onSend(command, id, reason)
  const account = row.instance.account
  const mode = live ? t`实盘，真钱` : t`模拟`
  return (
    <ConsoleDialog
      open={dialog !== null}
      onOpenChange={(next) => !next && onClose()}
      title={t`${name}实例`}
      description={t`对实例 ${id} 发出${name}`}
      led={command === 'resume' ? 'warn' : 'off'}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>{t`取消`}</Button>
          <Button variant={command === 'resume' ? 'primary' : command === 'stop' ? 'danger' : undefined} onClick={send}>
            {name}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        <p>{instanceCommandHint(command, id)}</p>
        {command === 'resume' && (
          <p className="kc-run-warn">
            <Trans>
              账户 {account}（{mode}）：恢复后策略会按规则重新下单。
            </Trans>
          </p>
        )}
        {command === 'resume' && budgets[id]?.riskPaused && (
          <p className="kc-run-warn">
            {t`风控暂停：回撤 ${budgets[id].riskPaused.drawdown} 碰到了线 ${budgets[id].riskPaused.line}；当前回撤 ${budgets[id].drawdown ?? '—'}。`}
          </p>
        )}
        <label className="kc-run-reason">
          <span>{t`原因（可不填）`}</span>
          <TextInput
            aria-label={t`原因`}
            placeholder={t`例：核对仓位`}
            value={reason}
            maxLength={ENGINE_STOP_REASON_MAX}
            autoComplete="off"
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
          />
        </label>
        <p className="kc-run-reason-hint">{t`写进引擎的干预日志；不填也能发。`}</p>
      </div>
    </ConsoleDialog>
  )
}

const DASH = '—'

/** 今日成交笔数；有新成交时数字闪一下（成交到了的反馈，不是装饰）。 */
function FillCount({ count }: { count: number | null }) {
  const [first] = useState(count)
  if (count === null) return <span>{DASH}</span>
  return (
    <span key={count} className={`kc-run-fills${count !== first ? ' is-new' : ''}`}>
      {count}
    </span>
  )
}
