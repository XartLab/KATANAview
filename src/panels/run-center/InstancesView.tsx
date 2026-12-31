// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  ENGINE_STOP_REASON_MAX,
  type EngineInstance,
  type EngineInstanceCommand,
  type EngineInstanceRecord,
  type EngineSnapshot,
} from '@katanaview/market/wire/engine'
import { type EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { EngineStore } from '../../connections/service/engine'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { TextInput } from '../../ui/TextInput'
import { useEngineCurrent } from './AttentionList'
import { useWidthOf } from '../kit/use-width-of'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { heldSize, heldUnits, type HeldUnits } from './held-size'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { instanceAlerts } from './instance-alerts'
import { InstanceCell, type InstanceCellId, type InstancePane } from './InstanceCell'
import { InstanceDetail } from './InstanceDetail'
import { InstanceLimitsForm } from './InstanceLimits'
import { InstanceParamsForm } from './InstanceParamsForm'
import { PlanLevelsDialog, type PlanLevelsDraft } from './PlanLevelsDialog'
import { RejectedOrders } from './RejectedOrders'
import {
  canCloseStop,
  closeStopOffer,
  instanceActionName,
  instanceCommandHint,
  instanceRows,
  instanceStatsDay,
  isRealMoney,
  sideName,
  planLevelsOf,
  versionLabel,
  type CloseStopOffer,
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

/** 一格一列时每列至少多宽（像素）：按 11px 字放得下两行短句量的，操作列是五个按钮的宽。 */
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

type Target = { instance: EngineInstance; birth?: string; launch: string; createdAt: number | null }
type Dialog = { command: EngineInstanceCommand; target: Target }
type InvalidReason = 'missing' | 'account' | 'rebuilt'

function lastCreation(snapshot: EngineSnapshot, id: string) {
  let at: number | null = null
  for (const row of snapshot.interventions ?? []) {
    if (
      row.instance === id &&
      row.action === 'instance.create' &&
      row.outcome === 'succeeded' &&
      row.recordedAt !== null
    ) {
      at = Math.max(at ?? row.recordedAt, row.recordedAt)
    }
  }
  return at
}

function commandTarget(instance: EngineInstance, snapshot: EngineSnapshot, record?: EngineInstanceRecord): Target {
  return {
    instance,
    birth: record?.birth,
    launch: JSON.stringify(record?.launch ?? null),
    createdAt: lastCreation(snapshot, instance.id),
  }
}

/** 用户在平仓确认框里看到的：哪些仓、方向、数量。 */
const heldText = (instance: EngineInstance | undefined) =>
  JSON.stringify((instance?.ownPositions ?? []).map((row) => [row.instrumentId, row.side, row.quantity]))

function invalidTarget(
  { instance, birth, launch, createdAt }: Target,
  snapshot: EngineSnapshot | null | undefined,
  next?: EngineInstanceRecord,
): InvalidReason | null {
  if (!snapshot) return 'missing'
  const latest = snapshot.instances.find((item) => item.id === instance.id)
  if (!latest) return 'missing'
  if (latest.account !== instance.account) return 'account'
  if (
    birth !== next?.birth ||
    createdAt !== lastCreation(snapshot, instance.id) ||
    latest.catalogId !== instance.catalogId ||
    (instance.state === 'stopped' && latest.state !== 'stopped') ||
    launch !== JSON.stringify(next?.launch ?? null)
  )
    return 'rebuilt'
  return null
}

export function InstancesView({
  snapshot,
  store,
  locked,
  records,
  rejects,
  now,
  selected,
  onSelect,
  linkId,
  closeAsk = null,
  onCloseAsked,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  /** 选中的实例。null 时没有可核对的实例。 */
  selected: string | null
  onSelect: (id: string) => void
  /** 服务记着的回测凭据和限额没落实项（engine.watch 的 view.records）。 */
  records: Record<string, EngineInstanceRecord>
  /** 最近被网关拒的引擎下单（view.orderRejects），新的在前。 */
  rejects: EngineOrderRejectRecord[]
  now: number
  /** 全局交易锁锁着：恢复是加风险的，锁着时不让恢复。 */
  locked: boolean
  /** 跟图表联动的频道（悬停拒单时图上对准那一刻）；没进联动组是 null。 */
  linkId: string | null
  /** 「要处理」里点了「平仓并停止」的实例：在这里打开同一个确认框，打开后回调清掉。 */
  closeAsk?: string | null
  onCloseAsked?: () => void
}) {
  const { t } = useLingui()
  // 要人处理的排最前，同类按离停手线的远近排（watch-model）；每行的「离停手还差多少」也从这里取。
  const watched = watchRows(instanceRows(snapshot), snapshot, records, now)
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
  const realMoney = isRealMoney(snapshot.engine)
  const live = realMoney === true
  const [open, setOpen] = useState<{ id: string; kind: InstancePane } | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // 由 props 推导的状态在渲染时调整：只在点了的那一下开框，之后每帧快照变了不重开。
  const [asked, setAsked] = useState<string | null>(null)
  if (closeAsk !== asked) {
    setAsked(closeAsk)
    const item = watched.find((entry) => idOf(entry) === closeAsk)
    if (item) {
      setNotice(null)
      setDialog({
        command: 'close_stop',
        target: commandTarget(item.row.instance, snapshot, records[item.row.instance.id]),
      })
    }
  }
  useEffect(() => {
    if (closeAsk !== null) onCloseAsked?.()
  }, [closeAsk, onCloseAsked])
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
  const { byRef } = useDirectoryView()
  const alertsOf = (item: WatchRow) => instanceAlerts(item, snapshot, records[item.row.instance.id], now, byRef)
  const cell = (part: InstanceCellId, item: WatchRow) => {
    const { row } = item
    const { id } = row.instance
    return (
      <InstanceCell
        part={part}
        item={item}
        snapshot={snapshot}
        record={records[id]}
        live={live}
        current={current}
        now={now}
        locked={locked}
        open={open?.id === id ? open.kind : null}
        onCommand={(command) => {
          setNotice(null)
          setDialog({ command, target: commandTarget(row.instance, snapshot, records[id]) })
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
    const { id, state } = row.instance
    const kind = open?.id === id ? open.kind : null
    if (kind === 'params') return <InstanceParamsForm row={row} />
    return (
      <>
        {kind === 'detail' && (
          <InstanceDetail
            item={item}
            snapshot={snapshot}
            alerts={alertsOf(item)}
            current={current}
            now={now}
            store={store}
          />
        )}
        {(kind === 'limits' || state === 'needs_setup') && (
          <InstanceLimitsForm
            key={id}
            instance={row.instance}
            realMoney={realMoney}
            store={store}
            gaps={records[id]?.limitsMissing}
          />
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
              rowState={{ isOpened: ({ row }) => row.instance.id === selected }}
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
        store={store}
        records={records}
        fresh={current}
        dialog={dialog}
        live={live}
        onClose={() => setDialog(null)}
        onCloseStop={() => setDialog((open) => open && { ...open, command: 'close_stop' })}
        onSend={async (command, id, reason) => {
          setDialog(null)
          const result = await store.instance(command, id, reason)
          if (!result.ok) {
            const name = instanceActionName(command)
            const message = result.message
            if (result.unanswered && command !== 'close_stop')
              return setNotice(t`${name} ${id} 没有回执，请在重连后核对实例状态。`)
            setNotice(
              command !== 'close_stop'
                ? t`${name} ${id} 没成功：${message}`
                : result.unanswered
                  ? t`平仓并停止 ${id}：没收到引擎回执，不知道有没有开始平仓。看实例状态，并到交易所核对持仓。（${message}）`
                  : t`平仓并停止 ${id} 没受理，什么都没改：${message}`,
            )
          }
        }}
      />
    </section>
  )
}

function CommandDialog({
  snapshot,
  store,
  records,
  fresh,
  dialog,
  live,
  onClose,
  onCloseStop,
  onSend,
}: {
  snapshot: EngineSnapshot
  store: EngineStore
  records: Record<string, EngineInstanceRecord>
  /** 快照是不是眼下的。 */
  fresh: boolean
  dialog: Dialog | null
  live: boolean
  onClose: () => void
  /** 停止框里点「平仓并停止」：换成确认框，列出要平什么。 */
  onCloseStop: () => void
  onSend: (command: EngineInstanceCommand, id: string, reason: string) => void
}) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const [reason, setReason] = useState('')
  const [shown, setShown] = useState<Dialog | null>(null)
  const [expired, setExpired] = useState<InvalidReason | null>(null)
  const [moved, setMoved] = useState(false)
  const invalidated = useRef<Target | null>(null)
  const target = dialog?.target
  // 每次开框绑定一次身份；切到平仓步骤仍是同一次操作。
  if (dialog && dialog !== shown) {
    setShown(dialog)
    if (target !== shown?.target) {
      setReason('')
      setExpired(null)
      setMoved(false)
    }
  }
  useEffect(() => {
    if (!target) return
    // 逐帧检查，避免 React 合并更新时漏掉实例短暂消失的那一帧。
    const check = () => {
      const view = store.get().view
      const issue = invalidTarget(target, view?.snapshot, view?.records[target.instance.id])
      if (issue) {
        invalidated.current = target
        setExpired((previous) => previous ?? issue)
      }
    }
    const unsubscribe = store.subscribe(check)
    check()
    return unsubscribe
  }, [store, target])
  const current = dialog ?? shown
  if (!current) return null
  const { command } = current
  const { instance } = current.target
  const { id, account } = instance
  const name = instanceActionName(command)
  const issue = expired ?? invalidTarget(current.target, snapshot, records[id])
  if (issue && !expired) setExpired(issue)
  const instruments = heldUnits(snapshot)
  // 要平哪些仓看眼下这一帧，不看点开时的那一行。
  const latest = snapshot.instances.find((item) => item.id === id)
  const offer = closeStopOffer(latest, fresh)
  const closing = command === 'close_stop'
  const blocked = !!issue || (closing && !canCloseStop(offer, latest?.closeUnfinished))
  const send = () => {
    if (!dialog || blocked || invalidated.current === dialog.target) return
    const view = store.get().view
    const changed = invalidTarget(dialog.target, view?.snapshot, view?.records[id])
    if (changed) return setExpired(changed)
    // 仓位变了而界面还没画出来：不发，等用户看到新的仓位再确认
    const held = heldText(view?.snapshot?.instances.find((item) => item.id === id))
    if (closing && held !== heldText(latest)) return setMoved(true)
    onSend(command, id, reason)
  }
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
          {!issue && command === 'stop' && offer?.kind === 'ready' && (
            <Button onClick={onCloseStop}>{t`平仓并停止…`}</Button>
          )}
          <Button
            variant={command === 'resume' ? 'primary' : command === 'stop' || closing ? 'danger' : undefined}
            disabled={blocked}
            onClick={send}
          >
            {name}
          </Button>
        </>
      }
    >
      <div className="kc-run-confirm">
        {issue ? (
          <p role="alert" className="kc-run-warn">
            {issue === 'missing'
              ? t`最新快照中已找不到此实例，请重新打开确认框。`
              : issue === 'account'
                ? t`实例账户已变更，请重新打开确认框。`
                : t`实例启动记录已变更，请重新打开确认框。`}
          </p>
        ) : (
          <>
            <p>{instanceCommandHint(command, id)}</p>
            {command === 'stop' && (
              <StopLeftovers snapshot={snapshot} current={fresh} instanceId={id} closable={offer?.kind === 'ready'} />
            )}
            {command === 'stop' && <CloseStopNote offer={offer} instruments={instruments} />}
            {closing && moved && (
              <p role="alert" className="kc-run-warn">{t`仓位刚变了，这次没有发出去。请核对下面的仓位再确认。`}</p>
            )}
            {closing &&
              (offer?.kind === 'ready' ? (
                <>
                  <CloseStopPositions positions={offer.positions} instruments={instruments} />
                  <p>{t`只平本实例名下的这些；手工开的仓和别的策略的仓位不动。`}</p>
                  <p className="kc-run-warn">
                    {live ? <Trans>实盘账户 {account}，确认后会真的平仓。</Trans> : <Trans>账户 {account}。</Trans>}
                  </p>
                </>
              ) : offer?.kind === 'none' && !blocked ? (
                <p>{t`引擎报告本实例名下已经没有仓位。确认后撤掉剩下的挂单并停止实例。`}</p>
              ) : offer ? (
                <CloseStopNote offer={offer} instruments={instruments} />
              ) : (
                <p className="kc-run-warn" role="alert">{t`实例状态已经变了，现在不能平仓并停止。`}</p>
              ))}
            {command === 'resume' && (
              <p className="kc-run-warn">
                {live ? (
                  <Trans>实盘账户 {account} 恢复后将重新下单。</Trans>
                ) : (
                  <Trans>账户 {account} 恢复后将重新下单。</Trans>
                )}
              </p>
            )}
            {command === 'resume' && instance.drawdown?.tripped && (
              <p className="kc-run-warn">{t`回撤线锁着：恢复后仍只许减仓，要加仓先解锁。`}</p>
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
                    // 平仓撤不回：只认点按钮。
                    if (!closing) send()
                  }
                }}
              />
            </label>
            <p className="kc-run-reason-hint">{t`写进引擎的干预日志；不填也能发。`}</p>
          </>
        )}
      </div>
    </ConsoleDialog>
  )
}

/** 只折算当前帧 own_positions 里的剩余量。 */
export function CloseStopPositions({
  positions,
  instruments,
}: {
  positions: NonNullable<EngineInstance['ownPositions']>
  instruments: HeldUnits
}) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  return (
    <ul className="kc-run-left-items" aria-label={t`要平的仓位`}>
      {positions.map((position) => {
        const code = instrumentCode(position.instrumentId)
        const side = sideName(position.side)
        const { text, hint } = heldSize(instruments, position.instrumentId, position.quantity, byRef)
        return (
          <li key={`${position.instrumentId}:${position.side}`} title={hint}>
            {t`${code} ${side}：现在要平 ${text}`}
          </li>
        )
      })}
    </ul>
  )
}

/** 不给「平仓并停止」时说明原因；给的时候什么都不写。 */
export function CloseStopNote({ offer, instruments }: { offer: CloseStopOffer; instruments: HeldUnits }) {
  const { t } = useLingui()
  const { byRef } = useDirectoryView()
  if (!offer || offer.kind === 'ready') return null
  if (offer.kind === 'unconfirmed') {
    const rows = [
      ...offer.unconfirmed.map((p) => ({ ...p, why: t`归属未确认` })),
      // 待认领的数量带方向，空头为负。
      ...offer.unclaimed.map((p) => ({
        instrumentId: p.instrumentId,
        side: p.quantity.startsWith('-') ? 'SHORT' : 'LONG',
        quantity: p.quantity.replace(/^-/, ''),
        why: t`等你认领`,
      })),
    ]
    return (
      <div role="alert">
        <p className="kc-run-warn">{t`下面的仓位不会被自动平掉，所以现在不能「平仓并停止」。先认领或到交易所核对。`}</p>
        <ul className="kc-run-left-items">
          {rows.map((row) => {
            const code = instrumentCode(row.instrumentId)
            const side = sideName(row.side)
            const { why } = row
            const { text, hint } = heldSize(instruments, row.instrumentId, row.quantity, byRef)
            return (
              <li key={`${why}:${row.instrumentId}:${row.side}`} title={hint}>
                {t`${why}：${code} ${side} ${text}`}
              </li>
            )
          })}
        </ul>
      </div>
    )
  }
  const text = {
    invalid: t`平仓清单中有无效的数量、品种或方向，整张清单暂时不能确认。请等引擎更新仓位。`,
    unsupported: t`引擎没有报告本实例要平哪些仓位，或报的读不懂（多半是旧版引擎），这里不给「平仓并停止」。要平现在的仓请到交易所操作。`,
    stale: t`快照过期或读不到，不知道现在要平哪些仓位，「平仓并停止」暂时不能用。`,
    none: t`引擎报告本实例名下没有要平的仓位。`,
  }[offer.kind]
  return <p className="kc-run-reason-hint">{text}</p>
}
