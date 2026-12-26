// SPDX-License-Identifier: AGPL-3.0-only
import { oldCodeNotice } from '../../connections/service/engine'
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { type EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { type EngineGuardMode, type EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { useMemo, useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { AttentionList, useEngineCurrent } from './AttentionList'
import { InstanceBudgetForm } from './InstanceBudgetForm'
import { InstanceLimitsForm, InstanceLimits } from './InstanceLimits'
import { EnginePnl } from './EnginePnl'
import { LaunchBacktest } from './LaunchBacktest'
import { InstanceParamsForm } from './InstanceParamsForm'
import { InstancePositions } from './InstancePositions'
import { RejectedOrders } from './RejectedOrders'
import {
  quoteCurrencyOf,
  drawdownLineNote,
  budgetSummary,
  guardHint,
  effectiveState,
  instanceActionName,
  instanceActions,
  instanceCommandHint,
  instanceLed,
  instanceRows,
  instanceStatsDay,
  instanceStateName,
  isRealMoney,
  unknownStateNote,
  isLiveExec,
  minutesUntil,
  pnlTone,
  type InstanceAction,
  type InstanceRow,
  versionLabel,
  instanceNotes,
} from './run-center-model'
import { StopLeftovers } from './StopLeftovers'
import { stopGapText, watchRows, type WatchRow } from './watch-model'

// 实例列表（#1478，ADR 0042）：一行一个实例，列是策略（名字加版本）、账户（带实盘或模拟牌）、品种、状态灯、操作。
// 按钮只给当下合法的那几个（迁移表在 run-center-model 的 instanceActions）。暂停、只停开仓、停止点了弹一个能不填的原因框（不是确认：减风险的永远发得出去）；
// 恢复要确认，框里写明账户和是否实盘，交易锁锁着时按钮灰着。「参数」在行内展开成表单。
// 今日盈亏与成交笔数是引擎算的（UTC 日，今天的成交；k-atana snapshot._today）。点一行选中这个实例，下面的计划、订单、成交、仓位只看它；再点本行清除订单筛选。

type InstancePane = 'params' | 'budget' | 'limits'

type Dialog = { command: InstanceAction; row: InstanceRow }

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
  linkId,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  /** 选中的实例。null 时没有可核对的实例。 */
  selected: string | null
  onSelect: (id: string) => void
  /** 服务存的各实例额度、回撤和风控暂停（engine.watch 的 view.budgets）。 */
  budgets: Record<string, EngineBudgetState>
  /** 各账户怎么守额度（engine.watch 的 view.accountGuards）。 */
  guards: Record<string, EngineGuardMode>
  /** 最近被网关拒的引擎下单（view.orderRejects），新的在前。 */
  rejects: EngineOrderRejectRecord[]
  now: number
  /** 全局交易锁锁着：恢复是加风险的，锁着时不让恢复。 */
  locked: boolean
  /** 跟图表联动的频道（悬停拒单时图上对准那一刻）；没进联动组是 null。 */
  linkId: string | null
}) {
  const { t } = useLingui()
  // 要人处理的排最前，同类按离停手线的远近排（watch-model）；每行的「离停手还差多少」也从这里取。
  const watched = watchRows(instanceRows(snapshot), snapshot, budgets, now)
  const rows = watched.map((item) => item.row)
  const watchOf = new Map(watched.map((item) => [item.row.instance.id, item]))
  const day = instanceStatsDay(snapshot)
  const current = useEngineCurrent(store, now)
  const section = useRef<HTMLElement>(null)
  // 「查看」选中实例，那一行在屏幕外时滚过去，不然看着像没反应。
  const show = (id: string) => {
    onSelect(id)
    section.current?.querySelector(`[data-instance="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  const live = isLiveExec(snapshot.engine.exec)
  const [open, setOpen] = useState<{ id: string; kind: InstancePane } | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // 待设置的实例直接展开限额表单
  const waiting = snapshot.instances.filter((item) => item.state === 'needs_setup').map((item) => item.id)
  const waitingKey = waiting.join(' ')
  const expanded = useMemo(
    () => new Set([...(open ? [open.id] : []), ...(waitingKey ? waitingKey.split(' ') : [])]),
    [open, waitingKey],
  )
  // 打开面板时已有的实例；之后出现的（刚挂上的）进场时滑入一下，告诉人「挂上了」
  const [initial] = useState(() => new Set(snapshot.instances.map((item) => item.id)))
  const toggle = (id: string, kind: InstancePane) =>
    setOpen(open?.id === id && open.kind === kind ? null : { id, kind })
  const columns: GridColumn<InstanceRow>[] = [
    {
      id: 'strategy',
      type: 'custom',
      text: (row) =>
        [
          row.name,
          versionLabel(row.version, row.versionDate),
          row.instance.id,
          row.instance.account,
          ...row.instance.symbols,
        ].join(' · '),
      cell: (row) => {
        const { instance } = row
        const state = effectiveState(instance, budgets[instance.id])
        const stateText = instanceStateName(state)
        return (
          <div className="kc-run-identity">
            <span className="kc-run-instance-state">
              <Led state={instanceLed(state)} label={t`状态：${stateText}`} />
              {stateText}
              {live && <span className="kc-run-exec is-live">{t`实盘`}</span>}
            </span>
            <div>
              <strong>{row.name}</strong>{' '}
              <span className="kc-run-strategy-id" title={row.version}>
                {versionLabel(row.version, row.versionDate)}
              </span>
            </div>
            {watchOf.get(instance.id)?.silentFor != null && (
              <div className="kc-run-note-inline is-warn">{t`没回音：在等 ${watchOf.get(instance.id)?.silentFor}`}</div>
            )}
            {row.outdated && <div className="kc-run-note-inline is-warn">{oldCodeNotice()}</div>}
            <div className="kc-run-strategy-id">{instance.id}</div>
            <div>{instance.account}</div>
            <div>{instance.symbols.join(' / ')}</div>
          </div>
        )
      },
    },
    {
      id: 'actions',
      type: 'custom',
      cell: (row) => {
        const { instance } = row
        const budget = budgets[instance.id]
        const state = effectiveState(instance, budget)
        const tone = pnlTone(instance.pnlToday)
        return (
          <div className="kc-run-control">
            <StopGap item={watchOf.get(instance.id)} currency={quoteCurrencyOf(instance.symbols[0])} />
            {instance.unrealized !== undefined && (
              <div className="kc-run-daily">
                {t`浮动盈亏`} <EnginePnl value={instance.unrealized} priceTs={instance.priceTs ?? null} now={now} />
              </div>
            )}
            <div className="kc-run-daily">
              {t`今日盈亏`}{' '}
              <span className={`kc-run-pnl${tone ? ` is-${tone}` : ''}`}>{instance.pnlToday ?? DASH}</span>
              {' · '}
              {t`今日成交`} <FillCount count={instance.fillsToday} />
              <div className="kc-run-note-inline">{t`今天成交，不含隔夜仓`}</div>
            </div>
            {unknownStateNote(instance) && (
              <div className="kc-run-note-inline is-warn">{unknownStateNote(instance)}</div>
            )}
            {instance.note && <div className="kc-run-note-inline is-warn">{instance.note}</div>}
            <InstancePositions
              now={now}
              snapshot={snapshot}
              instanceId={instance.id}
              symbols={instance.symbols}
              current={current}
            />
            <InstanceNotes {...instanceNotes(snapshot, instance.id)} />
            <InstanceLimits
              instance={instance}
              strategy={snapshot.strategies.find((item) => item.strategyId === instance.id)}
              now={now}
              store={store}
            />
            <LaunchBacktest launch={budget?.launch} schema={row.schema} />
            <div className="kc-run-budget-cell">
              <div>{budgetSummary(budget?.budget ?? null)}</div>
              {budget?.budget && <div className="kc-run-note-inline">{drawdownLineNote()}</div>}
              {budget?.drawdown != null && (
                <div>
                  {t`当前回撤 ${budget.drawdown}`} {quoteCurrencyOf(instance.symbols[0])}
                </div>
              )}
              {budget && budget.unpriced.length > 0 && (
                <div className="kc-run-note-inline is-warn">
                  {t`回撤暂时量不全：${budget.unpriced.join(' / ')} 还没有浮动盈亏`}
                </div>
              )}
              {budget?.pending && (
                <div className="kc-run-note-inline is-warn">
                  {now < budget.pending.confirmableAt
                    ? t`放宽待生效：${minutesUntil(budget.pending.confirmableAt, now)} 分钟后生效`
                    : t`放宽冷却已到，等你确认`}
                </div>
              )}
              <div className="kc-run-budget-hint">{guardHint(guards[instance.account])}</div>
            </div>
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
              {state !== 'stopped' && state !== 'error' && (
                <Button
                  size="sm"
                  aria-expanded={open?.id === instance.id && open.kind === 'limits'}
                  aria-label={t`限额 ${instance.id}`}
                  onClick={() => toggle(instance.id, 'limits')}
                >
                  {t`限额`}
                </Button>
              )}
            </span>
          </div>
        )
      },
    },
  ]
  // 905px 工作台右栏实测内容宽 301px。与成交和订单表一样留出滚动条位置，宽栏由 DataGrid 等比铺开。
  const layout: GridColumnLayout[] = [
    { id: 'strategy', label: t`策略`, width: 128, visible: true },
    { id: 'actions', label: t`操作`, width: 168, visible: true },
  ]
  return (
    <section ref={section} aria-label={t`实例`}>
      <AttentionList snapshot={snapshot} store={store} current={current} onSelect={show} />
      <h4 className="kc-run-title">
        {t`实例`}{' '}
        <span>
          {rows.length > 0 && <>{day} · </>}
          {t`${rows.length} 个实例`}
        </span>
      </h4>
      {rows.length === 0 ? (
        <p className="kc-run-empty">{t`引擎里没有实例`}</p>
      ) : (
        <DataGrid
          columns={columns}
          layout={layout}
          rows={rows}
          rowId={(row) => row.instance.id}
          label={t`实例`}
          rowProps={(row) => ({
            'data-instance': row.instance.id,
            'aria-current': row.instance.id === selected || undefined,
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
              ) : (open?.id === row.instance.id ? open.kind === 'limits' : row.instance.state === 'needs_setup') ? (
                <InstanceLimitsForm
                  key={row.instance.id}
                  instance={row.instance}
                  realMoney={isRealMoney(snapshot.engine)}
                  store={store}
                />
              ) : (
                <InstanceParamsForm row={row} />
              )}
            </div>
          )}
          expanded={expanded}
          onExpandedChange={(id, next) => setOpen(next ? { id, kind: open?.id === id ? open.kind : 'params' } : null)}
          density="relaxed"
          restoreRow={selected}
          isOpened={(row) => row.instance.id === selected}
          onOpen={(row) => onSelect(row.instance.id)}
          autoRowHeight
          ruled
          stretch
          fit
          classNames={{ root: 'kc-run-grid', cell: 'kc-run-cell', subrow: 'kc-run-params-row' }}
          collapseColumns={false}
        />
      )}
      <RejectedOrders rejects={rejects} linkId={linkId} />
      {notice && (
        <p className="kc-run-note is-warn" role="alert">
          {notice}
        </p>
      )}
      <CommandDialog
        snapshot={snapshot}
        fresh={current}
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
  snapshot,
  fresh,
  dialog,
  live,
  budgets,
  onClose,
  onSend,
}: {
  snapshot: EngineSnapshot
  /** 快照是不是眼下的。 */
  fresh: boolean
  dialog: Dialog | null
  live: boolean
  budgets: Record<string, EngineBudgetState>
  onClose: () => void
  onSend: (command: InstanceAction, id: string, reason: string) => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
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
  return (
    <ConsoleDialog
      open={dialog !== null}
      onOpenChange={(next) => !next && onClose()}
      title={t`${name}实例`}
      description={t`对实例 ${id} 发出${name}`}
      initialFocus={cancel}
      led={command === 'resume' ? 'warn' : 'off'}
      width={420}
      footer={
        <>
          <Button ref={cancel} onClick={onClose}>{t`取消`}</Button>
          <Button variant={command === 'resume' ? 'primary' : command === 'stop' ? 'danger' : undefined} onClick={send}>
            {name}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        <p>{instanceCommandHint(command, id)}</p>
        {command === 'stop' && <StopLeftovers snapshot={snapshot} current={fresh} instanceId={id} />}
        {command === 'resume' && (
          <p className="kc-run-warn">
            {live ? (
              <Trans>实盘账户 {account} 恢复后将重新下单。</Trans>
            ) : (
              <Trans>账户 {account} 恢复后将重新下单。</Trans>
            )}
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

/** 离停手还差多少：要人处理的实例（碰线、快到线）用警示色。 */
function StopGap({ item, currency }: { item: WatchRow | undefined; currency: string | null }) {
  if (!item) return null
  const hot = item.watch === 'risk_paused' || item.watch === 'near'
  return <div className={`kc-run-gap${hot ? ' is-hot' : ''}`}>{stopGapText(item.ruler, currency)}</div>
}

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

function InstanceNotes({ stop, why }: { stop: string | null; why: string | null }) {
  return (
    <>
      {stop && <div>{stop}</div>}
      {why && <div className="kc-run-note-inline">{why}</div>}
    </>
  )
}
