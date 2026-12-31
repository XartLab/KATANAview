// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/run-center.css'
import { AccountPnl } from './AccountPnl'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { ENGINE_STOP_REASON_MAX, type EngineSnapshot } from '@katanaview/market/wire/engine'
import { createStore, useSelector } from '@tanstack/react-store'
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { describeEngine, engine as sharedEngine, execName, type EngineStore } from '../../connections/service/engine'
import { engineProcessStore, requestEngineProcess } from '../../connections/service/engine-process'
import { localService } from '../../connections/service/local-service'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button, buttonClass } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { PanelHostContext, usePanelHost } from '../kit/host'
import { clearStrategyRunDraft, useStrategyRunDraft } from '../kit/strategy-run-draft'
import { useInstanceView } from './strategy/use-instance-view'
import { ExecutionAnalytics } from './strategy/ExecutionAnalytics'
import { StrategyPane } from './strategy/StrategyPane'
import { ListTable } from '../kit/table/ListTable'
import { ConnectSuggestion } from '../kit/market/ConnectSuggestion'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { AttachStrategyForm } from './AttachStrategyForm'
import { BacktestRuns } from './BacktestRuns'
import { EngineProcessControl } from './EngineProcessControl'
import { engineConfigHelp, engineStartHelp } from './engine-guide'
import { useDirectoryView } from '../../connections/sources/data-sources'
import { heldSize, heldUnits } from './held-size'
import { InstancesView } from './InstancesView'
import { MonitorView } from './MonitorView'
import { TaskRuns } from './TaskRuns'
import {
  allOrders,
  catalogRows,
  engineIdle,
  type EngineIdle,
  catalogStatusName,
  interventionActionName,
  interventionOutcomeName,
  interventionSourceName,
  isRealMoney,
  lastOrderAt,
  paramText,
  planRows,
  recentFills,
  recentInterventions,
  roleName,
  onTick,
  scopedTo,
  sideName,
  stateName,
  accountStopOf,
  workingOrders,
  versionLabel,
} from './run-center-model'
import { orderTypeName } from './strategy/activity'
import { RunTimeline } from './timeline/RunTimeline'
import { AttentionList, useEngineCurrent } from './AttentionList'
import { DrawdownGate } from './DrawdownGate'
import { DrawdownGateSettings } from './DrawdownGateSettings'
import { DrawdownStops } from './DrawdownStops'
import { isQueueUnreadable } from './ExceptionFacts'
import { EngineLocks } from './EngineLocks'
import { DrawdownRulers } from './risk/DrawdownRulers'
import { StaleSnapshot } from './StaleSnapshot'
import { StopLeftovers, Unattended } from './StopLeftovers'
import { unattended } from './leftovers-model'

// 运行中心（目录「量化」组，#409）：看外部引擎（Nautilus）的自动运行在不在干活、做了什么、做得怎么样，能叫它停。
// 引擎在自己的专用账户上跑、自己当网关（docs/architecture/trading/engines.md）：计划、持仓、挂单、成交只读；能做的是整台「停止」和按实例的暂停、只停开仓、恢复、停止、改参数（实例列表，#1478）。
// 停止只撤引擎没成交的入场单，止损留在交易所；引擎没回执就写明「引擎未确认停止」，不让人以为全停了。
// 停止时可以写原因（#708，可不填：停止永远能发），引擎记进它的干预日志；快照带了干预记录就列在「干预记录」表里，没带写「引擎未提供」。

const DASH = '—'

const NO_LOCK = createStore({ locked: false })

/** 全局交易锁锁着没有（宿主的执行客户端读到的）；没有宿主（单测里只渲染面板本身）当没锁。 */
function useTradeLocked(): boolean {
  const host = useContext(PanelHostContext)
  const locked = useSelector(host ? host.execution.store : NO_LOCK, (state) => state.locked)
  return locked
}

/** 每秒重画一次：桥不推帧时也要把「没有回音」显示出来。 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** 配过引擎连接的，起停钮在头上；就地建议只给还没配过的。 */
function EngineSuggestion({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const configured = useSelector(host.store, (state) =>
    state.prefs.connections.some((item) => item.provider === 'engine'),
  )
  return configured ? null : <ConnectSuggestion provider="engine" ctx={ctx} />
}

export function RunCenterBody({ ctx, store = sharedEngine }: { ctx: PanelContext; store?: EngineStore }) {
  const { t } = useLingui()
  const cancel = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  const now = useNow()
  const engineCurrent = useEngineCurrent(store, now)
  // 时间按显示时区写：时区变了要重画（子组件跟着这一层重画）。
  useDisplayZone()
  // 服务断线会保留最后一帧。即使还在心跳时限内，也不能用旧帧点亮引擎灯。
  const light = describeEngine(state.code === 'disconnected' ? { ...state, view: null } : state, now)
  const locked = useTradeLocked()
  const [closeAsk, setCloseAsk] = useState<string | null>(null)
  const hosted = useContext(PanelHostContext) !== null
  const snapshot = state.view?.snapshot ?? null
  const [confirming, setConfirming] = useState(false)
  const [review, setReview] = useState(false)
  const [analytics, setAnalytics] = useState<'market' | 'assets' | null>(null)
  const research = useStrategyRunDraft(ctx.workspaceId)
  const { view, trips, fresh, pickInstance, created, hasSelection } = useInstanceView(
    ctx,
    state.code ? null : state.view,
    now,
    hosted && analytics !== null,
  )
  const selected = view.selected?.id ?? null
  const analyzing = hosted && analytics !== null
  const [attaching, setAttaching] = useState(false)
  const [reason, setReason] = useState('')
  const running = snapshot?.engine.state === 'running'
  const runningCount =
    snapshot && fresh && running && !snapshot.engine.halted && !state.view?.protocolMismatch
      ? snapshot.instances.filter((row) => row.state === 'running').length
      : null
  const engineReady = running && fresh && !snapshot?.engine.halted
  const canAttach = engineReady && !locked
  // 启动窗口开着时引擎几秒没回音或锁上交易，窗口留着、只是不能启动：关掉再开会丢掉填好的内容和勾过的确认。
  const attachOpen = attaching || !!research
  const [attachShown, setAttachShown] = useState(false)
  if (attachShown !== (attachOpen && (canAttach || attachShown))) setAttachShown(!attachShown)
  // 断线重连后、第一帧到之前没有快照（#3162）：开着的启动窗口沿用上一帧认账户，不然会被卸掉、填好的丢了。
  const [lastSnapshot, setLastSnapshot] = useState(snapshot)
  if (snapshot && snapshot !== lastSnapshot) setLastSnapshot(snapshot)
  const attachTo = snapshot ?? (attachShown ? lastSnapshot : null)
  const linkId = ctx.instance?.group != null && ctx.sync?.crosshair ? ctx.instance.id : null
  const timeline = {
    store,
    strategies: snapshot?.strategies,
    instances: snapshot?.instances.map((row) => row.id) ?? [],
    onSelect: pickInstance,
    linkId,
    locate:
      ctx.instance?.group == null
        ? undefined
        : (symbol: string, from: number, to: number) => {
            if (ctx.instance?.symbol !== symbol) ctx.dispatch({ type: 'symbol', symbol })
            return ctx.dispatch({ type: 'showRange', symbol, from, to })
          },
  }
  // 「查看」选中实例，那一行在屏幕外时滚过去，不然看着像没反应。
  const showInstance = (id: string) => {
    setAnalytics(null)
    pickInstance(id)
    requestAnimationFrame(() =>
      root.current?.querySelector(`[data-instance="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' }),
    )
  }
  const instances = snapshot ? (
    <>
      <Unattended snapshot={snapshot} current={engineCurrent} />
      <DrawdownRulers
        snapshot={snapshot}
        current={engineCurrent}
        now={now}
        selected={selected}
        onSelect={pickInstance}
      />
      <InstancesView
        snapshot={snapshot}
        store={store}
        locked={locked}
        records={state.view?.records ?? {}}
        rejects={state.view?.orderRejects ?? []}
        now={now}
        selected={selected}
        onSelect={pickInstance}
        linkId={linkId}
        closeAsk={closeAsk}
        onCloseAsked={() => setCloseAsk(null)}
      />
      {snapshot.instances.length > 0 || hasSelection ? (
        <StrategyPane view={view} timeline={timeline} />
      ) : (
        // 实例都删了，以前的记录还能回看。
        <RunTimeline {...timeline} selected={null} />
      )}
    </>
  ) : state.view && state.view.link !== 'off' && !state.code ? (
    // 引擎断着的时候正是要回看的时候：没有快照也给时间带。
    <RunTimeline {...timeline} selected={null} />
  ) : null
  // 没有引擎的数据、也不是协议不匹配这类真故障：没启动引擎不是故障，头上只写一行灰字，不用警示色，也不摆停止钮（#2355，监控首屏）。
  const idleKind = snapshot || light.led === 'danger' ? null : engineIdle(state)
  const idle = idleKind !== null
  // 引擎起不来的真实原因在服务端的看护层（最后几行 stderr）：没引擎时问一次 /connections（30 秒 TTL），
  // 有原因就写在头上的灯旁边（#3198 判据 5：没连上要带原因）。
  const processStatus = useSyncExternalStore(
    engineProcessStore.subscribe,
    engineProcessStore.get,
    engineProcessStore.get,
  )
  const serviceStatus = useSyncExternalStore(
    localService.subscribe,
    () => localService.get().status,
    () => localService.get().status,
  )
  const processReason = idle ? processStatus.row?.reason : undefined
  useEffect(() => {
    if (!idle || !hosted || serviceStatus === 'checking') return
    void requestEngineProcess(localService.endpoint())
  }, [idle, hosted, serviceStatus])
  // 四种「没有引擎」各写各的字（#2358 审查），不混成「引擎没在运行」一句；原始说明留在 title。
  const idleText: Record<EngineIdle, string> = {
    'service-down': t`本机服务没连上`,
    'not-configured': t`本机服务没配外部引擎`,
    'not-running': t`引擎没在运行`,
    connecting: t`正在连引擎`,
  }
  const idleLabel = idleKind ? idleText[idleKind] : ''
  const idleLink =
    idleKind === 'not-running'
      ? { address: engineStartHelp(), label: t`怎么启动` }
      : idleKind === 'not-configured'
        ? { address: engineConfigHelp(), label: t`怎么配` }
        : null
  // 从回测来、引擎还不能接：写哪种「不能」。
  const researchBlock = idleLabel || t`引擎${light.text}`
  const openHelp = (address: string) => ctx.openDialog({ type: 'help', address })
  const confirmStop = () => {
    setConfirming(false)
    void store.stop(reason)
  }

  const stopButton = running && (
    <Button
      variant="danger"
      size="sm"
      disabled={state.stop.status === 'pending'}
      onClick={() => {
        setReason('')
        setConfirming(true)
      }}
    >
      {state.stop.status === 'pending' ? t`正在停止…` : t`停止引擎`}
    </Button>
  )
  const gate = snapshot?.engine.drawdownGate
  const compactGate =
    analyzing &&
    !!snapshot &&
    engineCurrent &&
    !snapshot.engine.exceptions?.some(isQueueUnreadable) &&
    ((!gate && snapshot.engine.exec === 'sandbox') || (gate?.status === 'ok' && !gate.missing.length))
  return (
    <div className="kc-run" ref={root}>
      {!analyzing && (
        <header className="kc-run-head">
          {idleKind ? (
            <span className="kc-run-light is-idle" title={light.detail}>
              <Led state="off" label={t`引擎：${idleLabel}`} />
              <span>
                {idleLabel}
                {idleLink && (
                  <>
                    {' '}
                    ·{' '}
                    <Button variant="link" size="sm" onClick={() => openHelp(idleLink.address)}>
                      {idleLink.label}
                    </Button>
                  </>
                )}
              </span>
              {processReason && <span className="kc-run-detail">{processReason}</span>}
            </span>
          ) : (
            <>
              <span className="kc-run-engine-status">
                <span className="kc-run-light">
                  <Led state={light.led} label={t`引擎：${light.text}`} />
                  <strong>{t`引擎：${light.text}`}</strong>
                </span>
                {snapshot && (
                  <>
                    <span className={`kc-run-exec${isRealMoney(snapshot.engine) ? ' is-live' : ''}`} title={t`执行端`}>
                      {execName(snapshot.engine.exec)}
                    </span>
                    <span>
                      {runningCount === null
                        ? t`策略状态待核实`
                        : t`策略运行 ${runningCount}/${snapshot.instances.length}`}
                    </span>
                  </>
                )}
              </span>
              <span className="kc-run-detail" title={light.detail}>
                {light.detail}
              </span>
            </>
          )}
          {hosted && <EngineProcessControl />}
          {hosted && (
            <Button
              size="sm"
              onClick={() => {
                setAnalytics('assets')
                if (root.current) root.current.scrollTop = 0
              }}
            >{t`组合资产`}</Button>
          )}
          {snapshot && snapshot.instances.length > 0 && (
            <>
              {hosted && (
                <Button
                  size="sm"
                  data-action="execution-analytics"
                  disabled={!fresh}
                  onClick={() => {
                    if (!view.selected && view.instances?.[0]) pickInstance(view.instances[0].id)
                    setAnalytics('market')
                    if (root.current) root.current.scrollTop = 0
                  }}
                >
                  {t`执行分析`}
                </Button>
              )}
              <Button size="sm" disabled={!view.selected} onClick={() => setReview(true)}>{t`实例复盘`}</Button>
            </>
          )}
          {canAttach && (
            <Button size="sm" variant="primary" onClick={() => setAttaching(true)}>
              {t`启动策略`}
            </Button>
          )}
          {stopButton}
          {snapshot && !engineCurrent && <StaleSnapshot receivedAt={state.view?.receivedAt ?? null} />}
        </header>
      )}
      {snapshot && (
        <AttentionList
          snapshot={snapshot}
          store={store}
          current={engineCurrent}
          locked={locked}
          onSelect={showInstance}
          onCloseAgain={setCloseAsk}
        />
      )}
      <StopLine state={state.stop} />
      {snapshot && !compactGate && (
        <DrawdownGate
          gate={snapshot.engine.drawdownGate}
          current={engineCurrent}
          ticketsUnreadable={snapshot.engine.exceptions?.some(isQueueUnreadable)}
        />
      )}
      {snapshot && <DrawdownStops exceptions={snapshot.engine.exceptions} current={engineCurrent} />}
      {snapshot && (
        <DrawdownGateSettings
          gate={snapshot.engine.drawdownGate}
          realMoney={isRealMoney(snapshot.engine) ?? undefined}
          current={engineCurrent}
          store={store}
        />
      )}
      {snapshot && <EngineLocks locks={snapshot.engine.locks} store={store} current={engineCurrent} locked={locked} />}
      {research && !canAttach && !attachShown && (
        <p className="kc-run-note is-warn" role="status">
          {engineReady
            ? t`还没启动 ${research.strategyId}：交易已锁定。解开交易锁后会自动打开启动窗口。`
            : t`还没启动 ${research.strategyId}：${researchBlock}。让引擎跑起来，启动窗口会自动打开，不用重新回测。`}{' '}
          {!engineReady && (
            <Button variant="link" size="sm" onClick={() => openHelp(idleLink?.address ?? engineStartHelp())}>
              {idleLink?.label ?? t`怎么启动`}
            </Button>
          )}{' '}
          <Button size="sm" onClick={() => clearStrategyRunDraft(ctx.workspaceId)}>{t`取消`}</Button>
        </p>
      )}
      {snapshot && review && (
        <ConsoleDialog
          open
          onOpenChange={setReview}
          title={t`实例复盘`}
          description={t`查看所选实例的盈亏、订单和成交`}
          width={840}
        >
          <div className="kc-run-body">
            {(snapshot.instances.length > 1 || !view.selected) && (
              <div role="group" aria-label={t`选择实例`}>
                {snapshot.instances.map((item) => (
                  <Button
                    key={item.id}
                    size="sm"
                    disabled={!fresh}
                    aria-pressed={selected === item.id}
                    onClick={() => pickInstance(item.id)}
                  >
                    {item.id}
                  </Button>
                ))}
              </div>
            )}
            <StrategyPane
              view={view}
              timeline={timeline}
              review={{
                trips,
                locate:
                  ctx.instance?.group == null
                    ? undefined
                    : (trip, closeTime) => {
                        const result = ctx.dispatch({
                          type: 'showRange',
                          symbol: trip.instrument,
                          from: trip.openTime,
                          to: closeTime,
                          trip: trip.id,
                        })
                        if (result.ok) setReview(false)
                        return result
                      },
              }}
            />
            {view.selected && (
              <Collapsible key={selected}>
                <CollapsibleTrigger
                  className={buttonClass({ variant: 'ghost', size: 'sm', className: 'kc-run-records' })}
                >
                  <span>
                    {t`引擎原始记录`} · {execName(snapshot.engine.exec)} · {view.selected.catalogId} ·{' '}
                    {view.selected.symbols.join(' / ') || DASH}
                  </span>
                </CollapsibleTrigger>
                <CollapsibleContent bare>
                  <ExecutionTables scoped={scopedTo(snapshot, selected)} selected={selected} />
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        </ConsoleDialog>
      )}
      {/* 没有引擎时就地建议（决策记录 0062）：探到 k-atana 就点一下由本机服务起引擎 */}
      {!analyzing && hosted && idle && <EngineSuggestion ctx={ctx} />}
      {/* 无人值守任务在本机服务里跑，跟引擎连不连无关；单测里只渲染面板本身（没有宿主）时不挂，免得去连服务。 */}
      {analyzing && (
        <ExecutionAnalytics
          ctx={ctx}
          initialPage={analytics}
          monitor={showInstance}
          view={view}
          pickInstance={pickInstance}
          controls={
            <>
              <span className="kc-run-light" title={light.detail}>
                <Led state={light.led} label={t`引擎：${light.text}`} />
                <span className={snapshot && isRealMoney(snapshot.engine) ? 'kc-run-exec is-live' : ''}>
                  {snapshot ? execName(snapshot.engine.exec) : light.text}
                </span>
              </span>
              {snapshot && !engineCurrent && <StaleSnapshot receivedAt={state.view?.receivedAt ?? null} />}
              {compactGate && !gate && (
                <span
                  className="kc-gate-missing"
                  role="status"
                  title={t`引擎没有报回撤闸状态，不能确认有没有闸。`}
                >{t`回撤闸未报`}</span>
              )}
              {compactGate && gate && <span className="kc-cost-note">{t`回撤闸：正常`}</span>}
              <Button
                size="sm"
                onClick={() => {
                  setAnalytics(null)
                  if (root.current) root.current.scrollTop = 0
                }}
              >{t`返回监控`}</Button>
              {stopButton}
            </>
          }
        />
      )}
      <div hidden={analyzing} className="kc-monitor-stack">
        {hosted ? (
          <MonitorView
            engineIdle={idleKind}
            instruments={snapshot ? heldUnits(snapshot) : undefined}
            unattended={snapshot ? Object.values(unattended(snapshot)).reduce((sum, list) => sum + list.length, 0) : 0}
            onOpenChannels={() => ctx.openDialog({ type: 'settings', page: 'channels' })}
            onNewAlert={() =>
              ctx.openDialog({ type: 'alert', ...(ctx.instance?.symbol ? { symbol: ctx.instance.symbol } : {}) })
            }
          >
            {instances}
          </MonitorView>
        ) : (
          <div className="kc-run-body">{instances}</div>
        )}
        {hosted && <BacktestRuns store={store} />}
        {hosted && <TaskRuns />}
        {snapshot && light.raw && (
          <details className="kc-run-details">
            <summary>{t`详情`}</summary>
            <pre>{light.raw}</pre>
          </details>
        )}
        {snapshot ? (
          <SnapshotView
            snapshot={snapshot}
            now={now}
            selected={selected}
            unavailable={!fresh || (hasSelection && !selected)}
          />
        ) : idle && hosted ? null : (
          // 在工作区里（监控概览）没起引擎时，头上那一行灰字加「怎么启动」已经说了，不再在底部摆一块同样意思的大卡（#2355）；
          // 命令只在链到的文档里。单测里只渲染面板本身（没有宿主）与协议不匹配这类真故障仍写全。
          <NoEngine store={store} off={idleKind === 'not-configured'} raw={light.raw} />
        )}
      </div>
      {attachTo && (canAttach || attachShown) && (
        <AttachStrategyForm
          key={JSON.stringify([
            state.view?.url,
            attachTo.engine.node,
            attachTo.engine.exec,
            attachTo.account.accountId,
          ])}
          open={attachOpen}
          blocked={
            canAttach
              ? null
              : engineReady
                ? t`交易已锁定，解开后才能启动。`
                : t`${researchBlock}，恢复后才能启动。填好的内容都留着。`
          }
          research={research}
          exec={attachTo.engine.exec}
          linesSupported={attachTo.engine.locks !== undefined}
          accountStop={accountStopOf(attachTo.engine.drawdownGate)}
          gate={attachTo.engine.drawdownGate}
          instances={attachTo.instances}
          instanceLimits={attachTo.instances.map((item) => item.ownLimits)}
          onCreated={created}
          onOpenChange={(open) => {
            setAttaching(open)
            if (!open && research) clearStrategyRunDraft(ctx.workspaceId)
          }}
          store={store}
          // 单测里只渲染面板本身时 ctx 是空的
          symbol={ctx.instance?.symbol ?? null}
          taken={attachTo.instances.map((item) => item.id)}
          live={isRealMoney(attachTo.engine) === true}
        />
      )}
      <ConsoleDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t`停止引擎`}
        description={t`叫引擎节点停下`}
        initialFocus={cancel}
        led="warn"
        width={420}
        footer={
          <>
            <Button ref={cancel} onClick={() => setConfirming(false)}>{t`取消`}</Button>
            <Button variant="danger" onClick={confirmStop}>
              {t`停止`}
            </Button>
          </>
        }
      >
        <div className="kc-run-confirm">
          <p>
            <Trans>引擎会撤掉没成交的入场单，然后停下。已经挂在交易所的止损和止盈留着，仓位不会被平掉。</Trans>
          </p>
          <StopLeftovers snapshot={snapshot} current={engineCurrent} />
          <label className="kc-run-reason">
            <span>{t`原因（可不填）`}</span>
            <TextInput
              aria-label={t`停止原因`}
              placeholder={t`例：核对仓位`}
              value={reason}
              maxLength={ENGINE_STOP_REASON_MAX}
              autoComplete="off"
              onChange={(event) => setReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  confirmStop()
                }
              }}
            />
          </label>
          <p className="kc-run-reason-hint">{t`写进引擎的干预日志；不填也能停，引擎记「未填」。`}</p>
        </div>
      </ConsoleDialog>
    </div>
  )
}

/** 没有引擎的数据：服务没配引擎、本机服务没连上、或引擎桥连不上（引擎没在运行）。原始报错放进可展开的「详情」，不直接甩给人看。 */
function NoEngine({ store, off, raw }: { store: EngineStore; off: boolean; raw: string | undefined }) {
  const { t } = useLingui()
  const title = off ? t`本机服务没有配外部引擎` : raw ? t`引擎没在运行` : t`没有引擎的数据`
  return (
    <PanelState tag="ENGINE" title={title} actions={!off && <Button onClick={() => store.retry()}>{t`重试`}</Button>}>
      <p>
        <Trans>
          自动运行由 k-atana 的引擎节点执行：在本机跑 <code>python scripts/katana.py engine --plan plan.json</code>（
          <code>--exec replay</code> 回放一段价格，不连交易所），本机服务会自己连上它的桥。
        </Trans>
      </p>
      {raw && (
        <details className="kc-run-details">
          <summary>{t`详情`}</summary>
          <pre>{raw}</pre>
        </details>
      )}
    </PanelState>
  )
}

function StopLine({ state }: { state: ReturnType<EngineStore['get']>['stop'] }) {
  if (state.status === 'idle' || state.status === 'pending') return null
  const at = formatTime(state.at)
  if (state.status === 'ok')
    return (
      <p className="kc-run-note" role="status">
        <Trans>引擎已确认停止（{at}）。交易所上的止损仍在。</Trans>
      </p>
    )
  const message = state.message
  return (
    <p className="kc-run-note is-warn" role="alert">
      <Trans>
        引擎未确认停止（{at}）：{message}，它可能还在跑，到运行引擎的那台机器上看一眼
      </Trans>
    </p>
  )
}

function SnapshotView({
  snapshot,
  now,
  selected,
  unavailable,
}: {
  snapshot: EngineSnapshot
  now: number
  selected: string | null
  unavailable: boolean
}) {
  const { t } = useLingui()
  const scoped = scopedTo(snapshot, selected)
  const { byRef } = useDirectoryView()
  const positionSize = (position: EngineSnapshot['positions'][number]) => {
    return heldSize(heldUnits(snapshot), position.instrumentId, position.quantity, byRef)
  }
  const plans = planRows(scoped)
  const last = lastOrderAt(scoped)
  const of = selected === null ? '' : ` · ${selected}`
  const lastText = last === null ? DASH : formatTime(last)
  return (
    <div className="kc-run-body">
      <CatalogView snapshot={snapshot} />

      {!unavailable && (
        <section aria-label={t`计划`}>
          <h4 className="kc-run-title">
            {t`计划`}
            {of} <span>{t`最近下单 ${lastText}`}</span>
          </h4>
          {plans.length === 0 ? (
            <p className="kc-run-empty">{t`引擎里没有计划`}</p>
          ) : (
            <ul className="kc-run-plans">
              {plans.map(({ strategy, stopOrder, locked, working }) => (
                <li key={strategy.strategyId} className={`kc-run-plan${strategy.errors.length > 0 ? ' is-error' : ''}`}>
                  <div className="kc-run-plan-head">
                    <strong>{strategy.planId ?? t`等信号`}</strong>
                    <span>{strategy.instrumentId}</span>
                    <span>{sideName(strategy.side)}</span>
                    <span>{strategy.done ? t`已了结` : stateName(strategy.state)}</span>
                    <span>{t`挂单 ${working}`}</span>
                  </div>
                  <dl className="kc-run-plan-nums">
                    <dt>{t`入场`}</dt>
                    <dd>{strategy.entryPrice ?? DASH}</dd>
                    <dt>{t`止损`}</dt>
                    <dd data-testid="run-stop">{strategy.stopPrice ?? DASH}</dd>
                    <dt>{strategy.side === 'long' ? t`最高` : strategy.side === 'unknown' ? t`极值` : t`最低`}</dt>
                    <dd>{strategy.extreme ?? DASH}</dd>
                    <dt>{t`止损已上移`}</dt>
                    <dd>{locked ?? DASH}</dd>
                    <dt>{t`交易所止损单`}</dt>
                    <dd>{stopOrder ? `${stopOrder.triggerPrice ?? DASH} · ${stopOrder.orderStatus}` : DASH}</dd>
                  </dl>
                  {strategy.errors.length > 0 && (
                    <ul className="kc-run-errors" role="alert" aria-label={t`策略错误`}>
                      {strategy.errors.map((error, index) => (
                        <li key={index}>{error}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <InterventionsView snapshot={snapshot} />

      {!unavailable && (
        <section aria-label={t`仓位`}>
          <h4 className="kc-run-title">
            {t`仓位`}
            {of}
          </h4>
          {scoped.positions.length === 0 ? (
            <p className="kc-run-empty">{t`没有仓位`}</p>
          ) : (
            <ListTable
              label={t`仓位`}
              rows={scoped.positions}
              rowId={(position) => `${position.instrumentId}|${position.strategyId}`}
              columns={[
                { id: 'instrument', label: t`品种`, width: 160, text: (position) => position.instrumentId },
                { id: 'side', label: t`方向`, width: 70, text: (position) => sideName(position.positionSide) },
                {
                  id: 'quantity',
                  label: t`数量`,
                  width: 100,
                  align: 'end',
                  text: (position) => positionSize(position).text,
                  title: (position) => positionSize(position).hint,
                },
                {
                  id: 'open',
                  label: t`开仓均价`,
                  width: 110,
                  align: 'end',
                  text: (position) => position.avgPxOpen ?? DASH,
                },
                {
                  id: 'unrealized',
                  label: t`浮动盈亏`,
                  width: 110,
                  align: 'end',
                  text: (position) => position.unrealizedPnl ?? DASH,
                },
                {
                  id: 'realized',
                  label: t`已实现`,
                  width: 110,
                  align: 'end',
                  text: (position) => position.realizedPnl ?? DASH,
                },
              ]}
            />
          )}
        </section>
      )}

      {!unavailable && <ExecutionTables scoped={scoped} selected={selected} />}

      <section aria-label={t`账户`}>
        <h4 className="kc-run-title">
          {t`账户`} <span>{snapshot.account.accountId ?? DASH}</span>
        </h4>
        <AccountPnl account={snapshot.account} now={now} />
        {snapshot.account.balances.length === 0 ? (
          <p className="kc-run-empty">{t`没有余额`}</p>
        ) : (
          <ListTable
            label={t`账户`}
            rows={snapshot.account.balances}
            rowId={(balance) => balance.currency}
            columns={[
              { id: 'currency', label: t`币种`, width: 90, text: (balance) => balance.currency },
              { id: 'total', label: t`总额`, width: 120, align: 'end', text: (balance) => balance.total },
              { id: 'free', label: t`可用`, width: 120, align: 'end', text: (balance) => balance.free },
              { id: 'locked', label: t`占用`, width: 120, align: 'end', text: (balance) => balance.locked },
            ]}
          />
        )}
      </section>
    </div>
  )
}

// 干预记录（#708，k-atana #220 的干预日志）：停止、解除停止、改配置这些人做的事。只显示引擎发来的；
// 引擎没带这个字段写「引擎未提供」，面板不自己记一份（自己记的跟引擎的日志对不上就是两本账）。
function InterventionsView({ snapshot }: { snapshot: EngineSnapshot }) {
  const { t } = useLingui()
  const rows = recentInterventions(snapshot)
  return (
    <section aria-label={t`干预记录`}>
      <h4 className="kc-run-title">{t`干预记录`}</h4>
      {rows === null ? (
        <p className="kc-run-empty">{t`引擎未提供`}</p>
      ) : rows.length === 0 ? (
        <p className="kc-run-empty">{t`还没有干预`}</p>
      ) : (
        <ListTable
          label={t`干预记录`}
          rows={rows}
          rowId={(row, index) => String(index)}
          columns={[
            {
              id: 'time',
              label: t`时间`,
              width: 90,
              type: 'time',
              value: (row) => row.recordedAt ?? undefined,
              format: { timeStyle: 'time' },
            },
            { id: 'action', label: t`动作`, width: 110, text: (row) => interventionActionName(row.action) },
            { id: 'source', label: t`来源`, width: 100, text: (row) => interventionSourceName(row.source) },
            // 结果（#1261）：失败的用失败色（token --signal-red），跟成功、已请求分开。原因是长短不定的自由文本、宽 320，
            // 排在结果后面，窄面板里才不会把结果挤出可见区域。
            {
              id: 'outcome',
              label: t`结果`,
              width: 80,
              text: (row) => interventionOutcomeName(row.outcome),
              render: (row) => (
                <span className={`kc-run-outcome${row.outcome === 'failed' ? ' is-failed' : ''}`}>
                  {interventionOutcomeName(row.outcome)}
                </span>
              ),
            },
            { id: 'reason', label: t`原因`, width: 320, text: (row) => row.reason },
          ]}
        />
      )}
    </section>
  )
}

// 策略库（k-atana #197）：引擎把整个库随每帧发来；一行一个策略，点开看默认参数、出处和代码在哪个目录。
// 代码本身在仓库里看，这里不复制一份。
function CatalogView({ snapshot }: { snapshot: EngineSnapshot }) {
  const { t } = useLingui()
  const rows = catalogRows(snapshot)
  return (
    <section aria-label={t`策略库`}>
      <h4 className="kc-run-title">
        {t`策略库`} <span>{t`${rows.length} 个策略`}</span>
      </h4>
      {rows.length === 0 ? (
        <p className="kc-run-empty">{t`引擎没有发来策略库`}</p>
      ) : (
        <ul className="kc-run-catalog">
          {rows.map(({ entry, running }) => (
            <li key={entry.id}>
              <details className="kc-run-strategy" data-status={entry.status}>
                <summary>
                  <strong>{entry.name}</strong>
                  <span className="kc-run-strategy-id" title={entry.version}>
                    {`${entry.id} · ${versionLabel(entry.version, entry.versionDate)}`}
                  </span>
                  <span className="kc-run-status" data-status={entry.status}>
                    {catalogStatusName(entry.status)}
                  </span>
                  <span>{entry.markets.join(' / ')}</span>
                  <span className="kc-run-strategy-run">
                    {running.length === 0
                      ? t`未运行`
                      : running
                          .map((strategy) => `${stateName(strategy.state)} · ${strategy.instrumentId}`)
                          .join(' | ')}
                  </span>
                </summary>
                <p className="kc-run-strategy-summary">{entry.summary}</p>
                <dl className="kc-run-plan-nums">
                  {Object.entries(entry.params).map(([key, value]) => (
                    <div key={key} className="kc-run-param">
                      <dt>{key}</dt>
                      <dd>{paramText(value)}</dd>
                    </div>
                  ))}
                </dl>
                <p className="kc-run-strategy-meta">{t`出处：${entry.sources.join(' | ')}`}</p>
                <p className="kc-run-strategy-meta">
                  <Trans>
                    代码：<code>{entry.path}</code>
                  </Trans>
                </p>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function ExecutionTables({ scoped, selected }: { scoped: EngineSnapshot; selected: string | null }) {
  const { t } = useLingui()
  // 选中一个实例时看它的全部订单（含成交了、撤了的），没选时只看挂着的
  const orders = selected === null ? workingOrders(scoped) : allOrders(scoped)
  const fills = recentFills(scoped)
  const of = selected === null ? '' : ` · ${selected}`
  const tickOf = (id: string) => scoped.instruments.find((item) => item.instrumentId === id)?.priceIncrement ?? null
  return (
    <>
      <section aria-label={selected === null ? t`挂单` : t`订单`}>
        <h4 className="kc-run-title">
          {selected === null ? t`挂单` : t`订单`}
          {of}
        </h4>
        {orders.length === 0 ? (
          <p className="kc-run-empty">{selected === null ? t`没有挂单` : t`没有订单`}</p>
        ) : (
          <ListTable
            label={selected === null ? t`挂单` : t`订单`}
            rows={orders}
            rowId={(order) => order.clientOrderId}
            columns={[
              { id: 'role', label: t`用途`, width: 64, text: (order) => (order.role ? roleName(order.role) : DASH) },
              { id: 'side', label: t`方向`, width: 50, text: (order) => sideName(order.orderSide) },
              { id: 'type', label: t`类型`, width: 100, text: (order) => orderTypeName(order.orderType) },
              { id: 'quantity', label: t`数量（原量）`, width: 100, align: 'end', text: (order) => order.quantity },
              { id: 'price', label: t`价格`, width: 100, align: 'end', text: (order) => order.price ?? DASH },
              {
                id: 'trigger',
                label: t`触发价`,
                width: 100,
                align: 'end',
                text: (order) => order.triggerPrice ?? DASH,
              },
              { id: 'filled', label: t`成交（原量）`, width: 100, align: 'end', text: (order) => order.filledQty },
              {
                id: 'avg',
                label: t`均价`,
                width: 100,
                align: 'end',
                text: (order) => (order.avgPx === null ? DASH : onTick(order.avgPx, tickOf(order.instrumentId))),
              },
              { id: 'status', label: t`状态`, width: 110, text: (order) => order.orderStatus },
            ]}
          />
        )}
      </section>

      <section aria-label={t`成交`}>
        <h4 className="kc-run-title">
          {t`成交`}
          {of}
        </h4>
        {fills.length === 0 ? (
          <p className="kc-run-empty">{t`还没有成交`}</p>
        ) : (
          <ListTable
            label={t`成交`}
            rows={fills}
            rowId={(fill) => fill.tradeId}
            columns={[
              {
                id: 'time',
                label: t`时间`,
                width: 90,
                type: 'time',
                value: (fill) => fill.tsEvent ?? undefined,
                format: { timeStyle: 'time' },
              },
              { id: 'instrument', label: t`品种`, width: 150, text: (fill) => fill.instrumentId },
              { id: 'side', label: t`方向`, width: 70, text: (fill) => sideName(fill.orderSide) },
              { id: 'quantity', label: t`数量（原量）`, width: 100, align: 'end', text: (fill) => fill.lastQty },
              { id: 'price', label: t`价格`, width: 100, align: 'end', text: (fill) => fill.lastPx },
              {
                id: 'commission',
                label: t`手续费`,
                width: 130,
                align: 'end',
                text: (fill) =>
                  fill.commission === null ? DASH : `${fill.commission} ${fill.commissionCurrency ?? ''}`,
              },
            ]}
          />
        )}
      </section>
    </>
  )
}
