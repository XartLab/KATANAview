// SPDX-License-Identifier: AGPL-3.0-only
import {
  SystemMonitor,
  type MonitorLink,
  type MonitorStrategy,
  type SystemMonitorLabels,
} from '@katana-ui/react/blocks'
import { Collapsible, CollapsibleContent, CollapsibleTrigger, HoldToConfirm } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { EstopResult } from '@katanaview/market/wire/trading'
import { useContext, useState, type ReactNode } from 'react'
import type { Component, Instance, MonitorView as View } from '../../connections/service/monitor'
import { textOf } from '../../i18n/text'
import { formatDateTime, formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button, buttonClass } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { Led } from '../../ui/Led'
import { PanelHostContext } from '../kit/host'
import { readLiveOrders, readPositions } from '../ledger-tables/ledger-view'
import { useLedgerRead, useLedgerState } from '../ledger-tables/use-ledger'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import { AlertRouting } from './AlertRouting'
import {
  ageText,
  dimensionLed,
  DIMENSION_ORDER,
  countOpenPositions,
  ESTOP_HOLD_MS,
  EVENTS_MAX,
  monitorWindow,
  estopTone,
  milliseconds,
  openActions,
  percent,
  sortComponents,
} from './monitor-model'
import type { EngineIdle } from './run-center-model'
import { ENGINE_CREATE_URL } from './engine-guide'
import { useMonitor } from './use-monitor'
import './monitor.css'

// 监控（#1991 M1）：打开就知道机器人和连接是否正常、哪个实例在跑、额度用了多少；出事一键停并看到停了什么。
// 参照：NinjaTrader Strategies 页签（Position、Sync）、Hummingbot status（连接状态、错误信息）、Grafana 的告警事件（异常排最前）。
// 数据都来自本机服务的 /monitor（页面关着服务也在记）；没有数据写「未连接」，不画数字。
// KatanaUI 0.8.0 SystemMonitor（MIT，2026-12-23 核对）内置急停在没有策略时禁用。只保留全局 EstopButton，含无策略、有挂单场景。

function useTitles() {
  const { t } = useLingui()
  const titles: Record<string, string> = {
    'link.down': t`连接断线`,
    'link.up': t`连接恢复`,
    'instance.error': t`实例报错`,
    'instance.error.report': t`实例报了一条错误`,
    'instance.riskPaused': t`实例回撤到线，已被暂停`,
    'instance.unsynced': t`实例仓位未同步`,
    'instance.state': t`实例状态变了`,
    'alert.price': t`价格告警`,
    'alert.health': t`监控告警`,
    'estop.done': t`急停已执行`,
    'channel.failed': t`通知渠道发送失败`,
  }
  return (code: string) => titles[code] ?? code
}

/** engineIdle：引擎没起时是哪一种（运行中心头上已经写了，这里的空态只用它换说法）；引擎连着是 null。 */
export function MonitorView({
  children,
  engineIdle = null,
  unattended = 0,
  onOpenChannels,
  onNewAlert,
}: {
  engineIdle?: EngineIdle | null
  /** 没有在跑的策略管着的仓位与挂单数；大于 0 时监控头不能说没事。 */
  unattended?: number
  children?: ReactNode
  /** 打开「设置 › 推送渠道」；没有外壳（单测里只渲染面板）就不给。 */
  onOpenChannels?: () => void
  /** 打开建价格提醒的窗（跟图上 Alt+A 同一个）；不给就不摆「新建提醒…」。 */
  onNewAlert?: () => void
}) {
  // 显示时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const { t } = useLingui()
  const monitor = useMonitor()
  const { view } = monitor
  const host = useContext(PanelHostContext)
  const [stop, setStop] = useState<{ result: EstopResult | null; failed: string | null } | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const estop = async () => {
    if (!host) return
    const result = await host.execution.risk.estop()
    setStop(
      result.ok && 'canceled' in result
        ? { result, failed: null }
        : { result: null, failed: result.ok ? t`没有回答` : textOf(result.message) },
    )
    monitor.refresh()
  }

  // 急停不依赖监控读不读得到：它走交易网关的全局 risk.estop()，监控断了也要摆着（#2358 审查）。
  if (view === null)
    return (
      <section className="kc-mon" aria-label={t`监控`}>
        <header className="kc-mon-head">
          <strong>{t`监控`}</strong>
          <span className="kc-mon-spacer" />
          {host && <EstopButton instances={null} onConfirm={() => void estop()} />}
        </header>
        {stop && <EstopOutcome outcome={stop} />}
        {children}
        <p className="kc-mon-empty" role="status">
          {monitor.failed ? t`没有连上本机服务：监控与告警跑在本机服务里` : t`正在读监控`}
        </p>
      </section>
    )

  const actions = openActions(view.events)
  return (
    <section className="kc-mon" aria-label={t`监控`}>
      <header className="kc-mon-head">
        <strong>{t`监控`}</strong>
        <span className={`kc-mon-count${actions > 0 ? ' is-hot' : ''}`} role="status" aria-label={t`监控告警`}>
          {actions > 0 ? t`${actions} 条告警未解除` : unattended === 0 && t`没有未解除的告警`}
        </span>
        {unattended > 0 && <span className="kc-mon-count is-hot">{t`${unattended} 项仓位或挂单没人管`}</span>}
        {monitor.failed && <span className="kc-mon-stale">{t`连接断了，下面是最后一次读到的`}</span>}
        <span className="kc-mon-spacer" />
        {host && <EstopButton instances={view.instances} onConfirm={() => void estop()} />}
      </header>
      {stop && <EstopOutcome outcome={stop} />}
      {children ? (
        <InstanceDiagnostics view={view} failed={monitor.failed} />
      ) : (
        <Instances instances={view.instances} engineIdle={engineIdle} />
      )}
      {children}
      <Overview view={view} showInstances={!children} />
      {/* 渠道在「设置 › 推送渠道」；价格提醒、监控规则、静默的表单不摆在正文里：一行一个入口（#2355）。 */}
      <p className="kc-mon-line">
        <span>
          {view.alerts.destinations.length === 0
            ? t`通知渠道：未设置`
            : t`通知渠道：${view.alerts.destinations.length} 个`}
        </span>
        {onOpenChannels && (
          <Button size="sm" onClick={onOpenChannels}>
            {t`渠道设置…`}
          </Button>
        )}
      </p>
      <p className="kc-mon-line">
        <span>{t`价格提醒、监控规则与静默`}</span>
        <Button size="sm" onClick={() => setSettingsOpen(true)}>
          {t`告警规则…`}
        </Button>
      </p>
      <ConsoleDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        title={t`告警规则`}
        description={t`价格提醒、监控规则、静默；渠道在「设置 › 推送渠道」`}
        width={640}
      >
        <div className="kc-mon-dialog">
          <AlertRouting view={view} refresh={monitor.refresh} onNewAlert={onNewAlert} />
        </div>
      </ConsoleDialog>
    </section>
  )
}

/**
 * 急停常驻（它调的是全局 risk.estop()：上交易锁、撤所有账户的挂单，不只停策略实例，#2358 审查）。
 * 有没停的实例、活动挂单或未平仓位时是危险色，三样都没有时是中性色（estopTone，纯函数）；台账没就绪（不知道有没有）按危险色。
 */
function EstopButton({ instances, onConfirm }: { instances: readonly Instance[] | null; onConfirm: () => void }) {
  const { t } = useLingui()
  const ledger = useLedgerState()
  const orders = useLedgerRead(readLiveOrders)
  const positions = useLedgerRead(readPositions)
  const known = ledger === 'ready' || ledger === 'unsaved'
  const tone = estopTone({
    instances,
    workingOrders: known ? orders.length : null,
    openPositions: known ? countOpenPositions(positions) : null,
  })
  return (
    <HoldToConfirm
      holdMs={ESTOP_HOLD_MS}
      onConfirm={onConfirm}
      tone={tone === 'danger' ? 'danger' : 'default'}
      hint={t`按住 ${ESTOP_HOLD_MS / 1000} 秒确认：锁交易、停引擎、撤挂单（止损留着，不平仓）`}
    >
      {t`急停`}
    </HoldToConfirm>
  )
}

function ConnectionDetails({ component }: { component: Component }) {
  const { t } = useLingui()
  const names: Record<string, string> = {
    market: t`行情`,
    depth: t`深度`,
    trading: t`交易`,
    contract: t`合约`,
    protection: t`保护单`,
    recovery: t`恢复`,
  }
  return (
    <div
      className="kc-mon-block"
      role="group"
      aria-label={component.name}
      data-state={component.state}
      data-stale={component.stale}
    >
      <strong>{component.name}</strong>
      {component.state !== 'up' && component.reason && <p className="kc-mon-note">{component.reason}</p>}
      {component.kind === 'connection' && component.state !== 'unknown' && (
        <ul className="kc-mon-dims" aria-label={t`连接的六个方面`}>
          {DIMENSION_ORDER.map((dimension) => {
            const item = component.dimensions[dimension]
            const label =
              item.state === 'unknown'
                ? t`服务还没报`
                : item.state === 'ok'
                  ? t`正常`
                  : item.state === 'degraded'
                    ? t`有缺口`
                    : t`断了`
            return (
              <li key={dimension} title={item.reason ?? label}>
                <Led small state={dimensionLed(item.state)} label={t`${names[dimension]}：${label}`} />
                <span>{names[dimension]}</span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function InstanceDiagnostics({ view, failed }: { view: View; failed: boolean }) {
  const { t } = useLingui()
  const { engine, instances } = view
  const at = engine?.receivedAt
  const stale = failed || engine?.link !== 'connected' || !engine.fresh
  const unsynced = instances.filter((row) => row.sync.state === 'unsynced').length
  const unknown = instances.some((row) => row.sync.state === 'unknown')
  const errors = instances.reduce((sum, row) => sum + (row.health?.errors.count ?? 0), 0)
  const summary = (
    <span className="kc-mon-checks">
      <span title={at == null ? undefined : formatDateTime(at)}>
        {t`引擎心跳`} {at == null ? '—' : formatTime(at)}
      </span>
      {stale && <span className="kc-mon-bad">{t`监控快照已过期`}</span>}
      {unsynced > 0 && <span className="kc-mon-bad">{t`未同步 ${unsynced}`}</span>}
      {!stale && !unsynced && instances.length > 0 && <span>{unknown ? t`仓位待核实` : t`仓位方向一致`}</span>}
      {errors > 0 && <span className="kc-mon-bad">{t`5 分钟错误 ${errors}`}</span>}
      {instances.length > 0 && <span>{t`实例诊断`}</span>}
    </span>
  )
  if (!instances.length) return summary
  return (
    <Collapsible>
      <CollapsibleTrigger className={buttonClass({ variant: 'ghost', size: 'sm', className: 'kc-mon-diagnostics' })}>
        {summary}
      </CollapsibleTrigger>
      <CollapsibleContent bare>
        <Instances instances={instances} engineIdle={null} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function Instances({ instances, engineIdle }: { instances: readonly Instance[]; engineIdle: EngineIdle | null }) {
  const { t } = useLingui()
  if (instances.length === 0) {
    // 无引擎快照时保留启动说明。能挂载时由运行中心提供操作入口。
    const why: Record<EngineIdle, string> = {
      'service-down': t`还没有在跑的策略：本机服务没连上，读不到引擎`,
      'not-configured': t`还没有在跑的策略：本机服务没有接引擎`,
      'not-running': t`还没有在跑的策略：要先启动引擎`,
      connecting: t`还没有在跑的策略：引擎还在连`,
    }
    return (
      <p className="kc-mon-empty" role="status">
        {engineIdle ? (
          why[engineIdle]
        ) : (
          <>
            {t`还没有在跑的策略`} ·{' '}
            <a href={ENGINE_CREATE_URL} target="_blank" rel="noreferrer noopener">
              {t`去建一个`}
            </a>
          </>
        )}
      </p>
    )
  }
  const dash = '—'
  const columns: ListColumn<Instance>[] = [
    { id: 'id', label: t`实例`, width: 120, cell: (row) => row.id },
    { id: 'state', label: t`状态`, width: 100, cell: (row) => row.state },
    {
      id: 'sync',
      label: t`同步`,
      width: 120,
      cell: (row) =>
        row.sync.state === 'unsynced' ? (
          <span className="kc-mon-bad" title={row.sync.detail}>
            {t`未同步`}
          </span>
        ) : row.sync.state === 'synced' ? (
          <span title={t`只核对了这个实例自己的方向，数量没有核对`}>{t`方向一致`}</span>
        ) : (
          <span title={t`这一帧里没有认到这个实例的策略，不能当作对得上`}>{t`待核实`}</span>
        ),
    },
    {
      id: 'position',
      label: t`仓位（引擎原量）`,
      width: 120,
      align: 'end',
      cell: (row) => (row.symbols.length === 1 ? (row.position ?? dash) : dash),
    },
    {
      id: 'errors',
      label: t`错误（5 分钟）`,
      width: 110,
      align: 'end',
      cell: (row) => (row.health ? String(row.health.errors.count) : dash),
    },
    {
      id: 'budget',
      label: t`回撤占线`,
      width: 100,
      align: 'end',
      cell: (row) => {
        const used = percent(row.budget.drawdownUsed)
        return used === null ? dash : `${used}%`
      },
    },
  ]
  return (
    <ListTable
      label={t`实例`}
      columns={columns}
      rows={instances}
      rowId={(row) => row.id}
      rowClass={(row) => (row.sync.state === 'unsynced' ? 'is-bad' : undefined)}
    />
  )
}

// 引擎还会报告 entries_stopped、risk_paused 等状态。四态表无法表达时只在下面的实例明细显示原值。
function strategyRow(instance: Instance): MonitorStrategy[] {
  const { state, id, account, symbols, position, budget } = instance
  if (state !== 'running' && state !== 'paused' && state !== 'stopped' && state !== 'error') return []
  return [
    {
      id,
      name: id,
      account,
      symbol: symbols.join(' · '),
      position: symbols.length === 1 ? position : null,
      status: state,
      quota: budget.drawdownUsed,
    },
  ]
}

function Overview({ view, showInstances }: { view: View; showInstances: boolean }) {
  const { t } = useLingui()
  const title = useTitles()
  const [all, setAll] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const { events } = view
  const { shown, beyond, canExpand, counts } = monitorWindow(events, all)
  const components = sortComponents(
    view.components.filter(
      (item) =>
        item.kind === 'connection' || (item.id === 'engine' && view.engine !== null && item.state !== 'unknown'),
    ),
  )
  const details = components.filter((item) => item.kind === 'connection' || (item.state !== 'up' && item.reason))
  const strategies = showInstances ? view.instances.flatMap(strategyRow) : []
  const links: MonitorLink[] = components.map((item) => ({
    id: item.id,
    name: item.id === 'engine' ? t`引擎` : item.name,
    state: item.state === 'down' ? 'error' : item.state === 'unknown' ? 'offline' : item.stale ? 'degraded' : 'ok',
    // 引擎这一项量的是前后两帧隔多久，不是延迟：连接那一列不写，下面的指标里叫帧间隔。
    latencyMs: item.state === 'unknown' || item.id === 'engine' ? null : (item.latency?.p50 ?? null),
    lastBeat: item.state === 'unknown' ? null : item.lastBeatAt,
    detail: item.reason,
  }))
  const labels: SystemMonitorLabels = {
    monitor: t`系统监控`,
    heading: t`运行概况`,
    notConnected: t`未连接`,
    links: t`连接状态`,
    strategies: t`策略实例`,
    metrics: t`监控指标`,
    events: t`事件流`,
    linkState: { ok: t`在线`, degraded: t`失联`, error: t`断线`, offline: t`未连接` },
    strategyStatus: { running: t`运行中`, paused: t`暂停`, stopped: t`已停止`, error: t`出错` },
    severity: { info: t`记录`, warn: t`请知悉`, error: t`要处理` },
    ago: (seconds) => {
      const age = ageText(0, seconds * 1000)
      if (!age) return t`还没有心跳`
      return age.unit === 's'
        ? t`${age.value} 秒前`
        : age.unit === 'm'
          ? t`${age.value} 分钟前`
          : t`${age.value} 小时前`
    },
    latency: (ms) => t`P50 ${milliseconds(ms)} 毫秒`,
    heartbeat: t`最后心跳`,
    noBeat: t`还没有心跳`,
    columns: {
      name: t`实例`,
      account: t`账户`,
      symbol: t`品种`,
      status: t`状态`,
      position: t`仓位（引擎原量）`,
      pnl: t`今日盈亏（不含隔夜仓）`,
      quota: t`回撤占线`,
      lastTrade: t`最近成交`,
      actions: t`操作`,
    },
    actions: { start: t`启动`, pause: t`暂停`, stop: t`停止` },
    emergencyStop: t`急停`,
    emergencyHint: t`按住确认`,
    emergencyDone: t`已确认`,
    eventKinds: t`事件类别`,
    eventSeverity: t`通知分级`,
    all: t`全部`,
    clearKinds: t`清除筛选`,
    noEvents: t`还没有事件`,
    quotaUsed: (percent) => t`回撤占线 ${percent}%`,
  }
  return (
    <>
      <Button size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? '▾' : '▸'} {labels.links} · {labels.linkState.ok}{' '}
        {links.filter((link) => link.state === 'ok').length}/{links.length}
      </Button>
      <SystemMonitor
        className={`kc-monitor-overview${expanded ? '' : ' compact'}${strategies.length ? '' : ' no-strategies'}${events.length ? '' : ' no-events'}`}
        links={links}
        strategies={strategies}
        metrics={components.flatMap((component, index) =>
          component.state === 'unknown'
            ? []
            : [
                {
                  key: component.id,
                  label: links[index]!.name,
                  value: milliseconds(component.latency?.p95),
                  unit: t`毫秒`,
                  note: component.id === 'engine' ? t`帧间隔 P95` : t`延迟 P95`,
                  series: [],
                  sparkLabel: t`没有历史序列`,
                },
              ],
        )}
        now={view.at}
        labels={labels}
        events={shown.map((event) => {
          const resolved = event.resolvedAt !== null && event.tier !== 'record'
          const tier = event.tier === 'action' ? 'error' : event.tier === 'notice' ? 'warn' : 'info'
          const state = resolved ? t`已解除` : labels.severity[tier]
          const count = counts.get(event.id)
          return {
            id: event.id,
            at: event.at,
            severity: resolved ? 'info' : tier,
            kind: event.code,
            text: [formatTime(event.at), count && `×${count}`, state, event.subject, event.detail]
              .filter(Boolean)
              .join(' · '),
          }
        })}
        eventKinds={Array.from(new Set(shown.map((event) => event.code)), (value) => ({ value, label: title(value) }))}
      />
      {events.length === 0 && <p className="kc-mon-empty" role="status">{t`还没有事件`}</p>}
      {canExpand && (
        <Button size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all
            ? t`只看最近几条`
            : beyond > 0
              ? t`显示最近 ${EVENTS_MAX} 条（另有 ${beyond} 条）`
              : t`显示全部 ${events.length} 条`}
        </Button>
      )}
      {all && beyond > 0 && (
        <p className="kc-mon-empty" role="status">
          {t`另有 ${beyond} 条更早的没有列出`}
        </p>
      )}
      {(expanded || links.some((link) => link.state === 'error' || link.state === 'degraded')) &&
        details.length > 0 && (
          <div className="kc-mon-strip" role="group" aria-label={t`连接详情`}>
            {details
              .filter((component) => expanded || component.state === 'down' || component.stale)
              .map((component) => (
                <ConnectionDetails key={component.id} component={component} />
              ))}
          </div>
        )}
    </>
  )
}

function EstopOutcome({ outcome }: { outcome: { result: EstopResult | null; failed: string | null } }) {
  const { t } = useLingui()
  const result = outcome.result
  if (!result || !result.ok)
    return (
      <p className="kc-mon-bad" role="alert">
        {t`急停没有完成：${outcome.failed ?? ''}`}
      </p>
    )
  return (
    <section className="kc-mon-stop" aria-label={t`急停结果`}>
      <p role="status">
        {t`已锁交易${result.engineRequested ? t`、请引擎停下` : ''}。撤了 ${result.canceled.length} 张单，已发撤单待确认 ${result.requested.length} 张，撤失败 ${result.failed.length} 张，留着 ${result.kept.length} 张（保护性止损），还有 ${result.positions.length} 个仓位（急停不平仓）。`}
      </p>
      <div className="kc-mon-stop-lists">
        <OrderList label={t`撤掉的单`} orders={result.canceled} />
        <OrderList label={t`已发撤单待确认`} orders={result.requested} />
        <ul aria-label={t`撤失败的单`}>
          {result.failed.length === 0 ? <li>{t`没有`}</li> : null}
          {result.failed.map((order) => (
            <li key={order.id}>
              {order.instrument} {order.side} {order.qty}: {order.reason}
            </li>
          ))}
        </ul>
        <OrderList label={t`留着的单`} orders={result.kept} />
        <ul aria-label={t`留着的仓位`}>
          {result.positions.length === 0 ? <li>{t`没有仓位`}</li> : null}
          {result.positions.map((position) => (
            <li key={`${position.account}|${position.instrument}|${position.leg}`}>
              {position.instrument} {position.leg} {position.qty}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function OrderList({ label, orders }: { label: string; orders: Extract<EstopResult, { ok: true }>['canceled'] }) {
  const { t } = useLingui()
  return (
    <ul aria-label={label}>
      {orders.length === 0 ? <li>{t`没有`}</li> : null}
      {orders.map((order) => (
        <li key={order.id}>
          {order.instrument} {order.side} {order.type} {order.qty}
          {order.price ? ` @ ${order.price}` : ''}
        </li>
      ))}
    </ul>
  )
}
