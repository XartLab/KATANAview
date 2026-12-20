// SPDX-License-Identifier: AGPL-3.0-only
import { HoldToConfirm } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { EstopResult } from '@katanaview/market/wire/trading'
import { useContext, useState } from 'react'
import type { Component, Instance, MonitorEvent, MonitorView as View } from '../../connections/service/monitor'
import { textOf } from '../../i18n/text'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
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
  eventWindow,
  estopTone,
  linkLed,
  milliseconds,
  openActions,
  percent,
  sortComponents,
} from './monitor-model'
import type { EngineIdle } from './run-center-model'
import { ENGINE_CREATE_URL } from './engine-guide'
import { useMonitor } from './use-monitor'

// 监控（#1991 M1）：打开就知道机器人和连接是否正常、哪个实例在跑、额度用了多少；出事一键停并看到停了什么。
// 参照：NinjaTrader Strategies 页签（Position、Sync）、Hummingbot status（连接状态、错误信息）、Grafana 的告警事件（异常排最前）。
// 数据都来自本机服务的 /monitor（页面关着服务也在记）；没有数据写「未连接」，不画数字。
// 组件：@katana-ui/react 还没有 SystemMonitor（KatanaUI 待发版），这一版用已有的件（Led、ListTable、HoldToConfirm）搭骨架，等发版后整块换成 SystemMonitor。

type Now = number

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
  engineIdle = null,
  onOpenChannels,
  onNewAlert,
}: {
  engineIdle?: EngineIdle | null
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
  const now: Now = view?.at ?? 0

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
        <span className={`kc-mon-count${actions > 0 ? ' is-hot' : ''}`} role="status" aria-label={t`待处理`}>
          {actions > 0 ? t`${actions} 件待处理` : t`没有待处理的事`}
        </span>
        {monitor.failed && <span className="kc-mon-stale">{t`连接断了，下面是最后一次读到的`}</span>}
        <span className="kc-mon-spacer" />
        {host && <EstopButton instances={view.instances} onConfirm={() => void estop()} />}
      </header>
      {stop && <EstopOutcome outcome={stop} />}
      <StatusStrip view={view} now={now} />
      <Instances instances={view.instances} engineIdle={engineIdle} />
      <EventFeed events={view.events} />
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
          <AlertRouting
            view={view}
            refresh={monitor.refresh}
            // 告警规则窗是模态的：先关它，再开建提醒的窗，免得两层模态抢焦点。
            onNewAlert={
              onNewAlert &&
              (() => {
                setSettingsOpen(false)
                onNewAlert()
              })
            }
          />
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

function Age({ at, now }: { at: number | null; now: Now }) {
  const { t } = useLingui()
  const age = ageText(at, now)
  if (age === null) return <>{t`还没有心跳`}</>
  return (
    <>{age.unit === 's' ? t`${age.value} 秒前` : age.unit === 'm' ? t`${age.value} 分钟前` : t`${age.value} 小时前`}</>
  )
}

function Block({ component, now }: { component: Component; now: Now }) {
  const { t } = useLingui()
  const names: Record<string, string> = {
    market: t`行情`,
    depth: t`深度`,
    trading: t`交易`,
    contract: t`合约`,
    protection: t`保护单`,
    recovery: t`恢复`,
  }
  const p50 = milliseconds(component.latency?.p50)
  const p95 = milliseconds(component.latency?.p95)
  const state =
    component.state === 'down' ? t`断线` : component.stale ? t`失联` : component.state === 'up' ? t`在线` : t`未连接`
  return (
    <div
      className="kc-mon-block"
      role="group"
      aria-label={component.name}
      data-state={component.state}
      data-stale={component.stale}
    >
      <div className="kc-mon-block-head">
        <Led state={linkLed(component.state, component.stale)} label={t`${component.name}：${state}`} />
        <strong>{component.name}</strong>
        <span className="kc-mon-state">{state}</span>
      </div>
      {component.state === 'unknown' ? (
        <p className="kc-mon-note">{component.reason ?? t`未连接`}</p>
      ) : (
        <dl className="kc-mon-readout">
          <dt>{t`延迟`}</dt>
          <dd>{p50 && p95 ? t`${p50} / ${p95} 毫秒` : t`无数据`}</dd>
          <dt>{t`最后心跳`}</dt>
          <dd>
            <Age at={component.lastBeatAt} now={now} />
          </dd>
          {component.state === 'down' && component.reason && (
            <>
              <dt>{t`原因`}</dt>
              <dd>{component.reason}</dd>
            </>
          )}
        </dl>
      )}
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

function StatusStrip({ view, now }: { view: View; now: Now }) {
  const { t } = useLingui()
  const connections = sortComponents(view.components.filter((item) => item.kind === 'connection'))
  const engine = view.components.find((item) => item.id === 'engine')
  return (
    <div className="kc-mon-strip" role="group" aria-label={t`连接状态`}>
      {/* 引擎没连上不再摆一张「未连接」的卡：头上那一行已经说了（引擎没在运行 · 怎么启动，#2355）。 */}
      {view.engine !== null && engine && engine.state !== 'unknown' && (
        <Block component={{ ...engine, name: t`引擎` }} now={now} />
      )}
      {connections.length === 0 ? (
        <div className="kc-mon-block" role="group" aria-label={t`连接`} data-state="unknown">
          <div className="kc-mon-block-head">
            <Led state="off" label={t`连接：未连接`} />
            <strong>{t`连接`}</strong>
            <span className="kc-mon-state">{t`未连接`}</span>
          </div>
        </div>
      ) : (
        connections.map((component) => <Block key={component.id} component={component} now={now} />)
      )}
    </div>
  )
}

function Instances({ instances, engineIdle }: { instances: readonly Instance[]; engineIdle: EngineIdle | null }) {
  const { t } = useLingui()
  if (instances.length === 0) {
    // 引擎连着：给去建一个的入口（链到文档，实例由引擎的计划文件建，面板不新建）；引擎没连：不说「去建」，说引擎的状况（#2358 审查）。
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
          t`已同步`
        ) : (
          dash
        ),
    },
    { id: 'position', label: t`仓位`, width: 90, align: 'end', cell: (row) => row.position ?? dash },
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

function EventFeed({ events }: { events: readonly MonitorEvent[] }) {
  const { t } = useLingui()
  const title = useTitles()
  const [all, setAll] = useState(false)
  const { shown, beyond, canExpand } = eventWindow(events, all)
  return (
    <section className="kc-mon-events" aria-label={t`事件流`}>
      <h4>{t`事件流`}</h4>
      {events.length === 0 ? (
        <p className="kc-mon-empty" role="status">
          {t`还没有事件`}
        </p>
      ) : (
        <ol>
          {shown.map((event) => (
            <li key={event.id} data-tier={event.tier} data-open={event.resolvedAt === null && event.tier === 'action'}>
              <span className="kc-mon-tier">
                {event.tier === 'action' ? t`要处理` : event.tier === 'notice' ? t`请知悉` : t`记录`}
              </span>
              <time>{formatTime(event.at)}</time>
              <strong>{title(event.code)}</strong>
              <span>{event.subject}</span>
              <span className="kc-mon-detail">{event.detail}</span>
              {event.resolvedAt !== null && event.tier !== 'record' && <em>{t`已解除`}</em>}
            </li>
          ))}
        </ol>
      )}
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
    </section>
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
