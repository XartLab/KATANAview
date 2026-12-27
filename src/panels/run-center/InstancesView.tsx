// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { type EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import { type EngineGuardMode, type EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { useMemo, useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { useEngineCurrent } from './AttentionList'
import { useWidthOf } from '../kit/use-width-of'
import { instanceAlerts } from './instance-alerts'
import { InstanceBudgetForm } from './InstanceBudgetForm'
import { InstanceCell, type InstanceCellId, type InstancePane } from './InstanceCell'
import { InstanceDetail } from './InstanceDetail'
import { InstanceLimitsForm } from './InstanceLimits'
import { InstanceParamsForm } from './InstanceParamsForm'
import { PlanLevelsDialog, type PlanLevelsDraft } from './PlanLevelsDialog'
import { RejectedOrders } from './RejectedOrders'
import {
  instanceActionName,
  instanceCommandHint,
  instanceRows,
  instanceStatsDay,
  isLiveExec,
  isRealMoney,
  planLevelsOf,
  versionLabel,
  type InstanceAction,
  type InstanceRow,
} from './run-center-model'
import { StopLeftovers } from './StopLeftovers'
import { useSteadyRows } from './use-steady-rows'
import { heldBack, keepOrder, watchRows, type WatchRow } from './watch-model'
import './instances.css'

// 实例列表（#1478，ADR 0042）：一行一个实例，够宽时一格一列，不够时折成几行；每格在 InstanceCell，点开的细节在 InstanceDetail。
// 按钮只给当下合法的那几个（迁移表在 run-center-model 的 instanceActions）。暂停、只停开仓、停止点了弹一个能不填的原因框（不是确认：减风险的永远发得出去）；
// 恢复要确认，框里写明账户和是否实盘，交易锁锁着时按钮灰着。「参数」在行内展开成表单。
// 今日盈亏与成交笔数是引擎算的（UTC 日，今天的成交；k-atana snapshot._today）。点一行选中这个实例并展开细节，下面的计划、订单、成交、仓位只看它；再点本行收起细节、清除订单筛选。

/** 一格一列时每列至少多宽（像素）：按 11px 字放得下两行短句量的，操作列是六个按钮的宽。 */
const WIDTHS = { identity: 252, symbol: 116, position: 100, today: 96, line: 164, launch: 104, actions: 275 }
/** 列表比这窄就把一行折起来。 */
const WIDE = Object.values(WIDTHS).reduce((sum, width) => sum + width, 0)

const rowText = (row: InstanceRow) =>
  [
    row.name,
    versionLabel(row.version, row.versionDate),
    row.instance.id,
    row.instance.account,
    ...row.instance.symbols,
  ].join(' · ')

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
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const idOf = (item: WatchRow) => item.row.instance.id
  const { held, handlers, refresh } = useSteadyRows(area, {
    order: watched.map(idOf),
    urgent: new Set(watched.filter((item) => item.urgent).map(idOf)),
  })
  const rows = keepOrder(watched, idOf, held?.order ?? null)
  const waitingUp = heldBack(watched, held)
  const day = instanceStatsDay(snapshot)
  const current = useEngineCurrent(store, now)
  const live = isLiveExec(snapshot.engine.exec)
  const [open, setOpen] = useState<{ id: string; kind: InstancePane } | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // 改价框按点开时的现价起草：之后引擎自己挪了止损，没动过的那一项不会被发回去。
  const [editing, setEditing] = useState<PlanLevelsDraft | null>(null)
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
  const alertsOf = (item: WatchRow) => instanceAlerts(item, snapshot, budgets[item.row.instance.id], now)
  const cell = (part: InstanceCellId, item: WatchRow) => {
    const { row } = item
    const { id } = row.instance
    return (
      <InstanceCell
        part={part}
        item={item}
        snapshot={snapshot}
        budget={budgets[id]}
        live={live}
        current={current}
        now={now}
        locked={locked}
        open={open?.id === id ? open.kind : null}
        onCommand={(command) => {
          setNotice(null)
          setDialog({ command, row })
        }}
        onEditLevels={() => {
          setNotice(null)
          const levels = planLevelsOf(snapshot, id)
          if (levels) setEditing({ id, ...levels })
        }}
        onToggle={(kind) => toggle(id, kind)}
      />
    )
  }
  // 够宽就一格一列，不够就把这几格叠进一格，由 instances.css 按列表自己的宽度排成两到五行。
  const wide = (useWidthOf(box) ?? 0) >= WIDE
  const layout: GridColumnLayout[] = wide
    ? [
        { id: 'identity', label: t`策略`, width: WIDTHS.identity, visible: true },
        { id: 'symbol', label: t`品种`, width: WIDTHS.symbol, visible: true },
        { id: 'position', label: t`仓位`, width: WIDTHS.position, visible: true },
        { id: 'today', label: t`今日盈亏`, width: WIDTHS.today, visible: true },
        { id: 'line', label: t`离停手`, width: WIDTHS.line, visible: true },
        { id: 'launch', label: t`启动时的回测`, width: WIDTHS.launch, visible: true },
        { id: 'actions', label: t`操作`, width: WIDTHS.actions, visible: true, align: 'end' },
      ]
    : [{ id: 'all', label: t`实例`, width: 240, visible: true }]
  const columns: GridColumn<WatchRow>[] = wide
    ? layout.map(({ id }) => ({
        id,
        type: 'custom' as const,
        text: ({ row }: WatchRow) => (id === 'identity' ? rowText(row) : ''),
        cell: (item: WatchRow) => cell(id as InstanceCellId, item),
      }))
    : [
        {
          id: 'all',
          type: 'custom',
          text: ({ row }) => rowText(row),
          cell: (item) => (
            <div className="kc-ins-fold">
              {cell('identity', item)}
              <div className="kc-ins-holding">
                {cell('symbol', item)}
                {cell('position', item)}
              </div>
              {cell('today', item)}
              {cell('line', item)}
              {cell('launch', item)}
              {cell('actions', item)}
            </div>
          ),
        },
      ]
  const pane = (item: WatchRow) => {
    const { row } = item
    const { id, account, state } = row.instance
    const kind = open?.id === id ? open.kind : null
    if (kind === 'params') return <InstanceParamsForm row={row} />
    if (kind === 'budget')
      return <InstanceBudgetForm row={row} state={budgets[id]} now={now} store={store} guard={guards[account]} />
    return (
      <>
        {kind === 'detail' && (
          <InstanceDetail
            item={item}
            snapshot={snapshot}
            budget={budgets[id]}
            guard={guards[account]}
            alerts={alertsOf(item)}
            current={current}
            now={now}
            store={store}
          />
        )}
        {(kind === 'limits' || state === 'needs_setup') && (
          <InstanceLimitsForm key={id} instance={row.instance} realMoney={isRealMoney(snapshot.engine)} store={store} />
        )}
      </>
    )
  }
  return (
    <section aria-label={t`实例`}>
      <div ref={setArea} {...handlers}>
        <h4 className="kc-run-title">
          {t`实例`}{' '}
          <span className="kc-ins-refresh" role="status">
            {waitingUp > 0 && (
              <Button variant="link" size="sm" onClick={refresh}>
                {t`有 ${waitingUp} 个要处理，点这里排到前面`}
              </Button>
            )}
          </span>
          <span className="kc-ins-count">
            {rows.length > 0 && <>{day} · </>}
            {t`${rows.length} 个实例`}
          </span>
        </h4>
        {rows.length === 0 ? (
          <p className="kc-run-empty">{t`引擎里没有实例`}</p>
        ) : (
          <div ref={setBox} className={`kc-ins${wide ? ' is-wide' : ''}`}>
            <DataGrid
              columns={columns}
              layout={layout}
              rows={rows}
              rowId={(item) => item.row.instance.id}
              label={t`实例`}
              hideHeader={!wide}
              rowProps={({ row: { instance } }) => ({
                'data-instance': instance.id,
                'aria-current': instance.id === selected || undefined,
                ...(initial.has(instance.id) ? {} : { 'data-new': '' }),
              })}
              renderSubRow={(item) => <div className="kc-run-params-pane">{pane(item)}</div>}
              expanded={expanded}
              onExpandedChange={(id, next) => setOpen(next ? { id, kind: 'detail' } : null)}
              density="relaxed"
              restoreRow={selected}
              isOpened={({ row }) => row.instance.id === selected}
              onOpen={({ row }) => {
                const { id } = row.instance
                const shown = open?.id === id && open.kind === 'detail'
                setOpen(shown ? null : { id, kind: 'detail' })
                // onSelect 再点一次是取消：细节和选中一起开、一起收。
                if (shown === (selected === id)) onSelect(id)
              }}
              autoRowHeight
              ruled
              stretch
              fit
              classNames={{ root: 'kc-run-grid', cell: 'kc-run-cell', subrow: 'kc-run-params-row' }}
              collapseColumns={false}
            />
          </div>
        )}
      </div>
      <RejectedOrders rejects={rejects} linkId={linkId} />
      {notice && (
        <p className="kc-run-note is-warn" role="alert">
          {notice}
        </p>
      )}
      {editing && (
        <PlanLevelsDialog
          key={editing.id}
          opened={editing}
          snapshot={snapshot}
          current={current}
          live={live}
          locked={locked}
          store={store}
          onClose={() => setEditing(null)}
          onDone={(text) => {
            setEditing(null)
            setNotice(text)
          }}
        />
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
