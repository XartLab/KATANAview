'use client'

// 告警面板是 TSP 监控规则引擎的订阅端：规则的定义与求值归属 TSP，本面板不实现任何规则引擎。
// 只做四件事：订阅推送（经 app/api/data-management/alert-stream 代理，不直连上游）、
// 按四类监控归类、把连接状态摆在使用者面前、点击告警把交易品种推给主组。
// 上游失败与非 A 股交易品种都走显式分支，任何情况下都不回落 fixture。
import { useEffect, useMemo, useState } from 'react'
import { isTspResult, type TspResult } from '@/lib/tsp-envelope'
import { isAShareInstrumentCode, isRecord, type TspMonitorOption } from '@/lib/tsp-market-flow'
import {
  groupTspAlerts,
  isTspAlertResult,
  mergeTspAlerts,
  TSP_ALERT_PROXY_EVENTS,
  TSP_ALERT_SOURCE,
  type TspMonitorAlert,
} from '@/lib/tsp-monitor-alerts'
import { PanelShell } from '../panel-shell'
import styles from './alerts.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const ALERT_STREAM_URL = '/api/data-management/alert-stream'
const MONITOR_OPTIONS_URL = '/api/data-management?view=tsp-monitor-options'
/** 上游心跳约 15s 一次；连续三次没到就判定停更，而不是继续假装盘中没有信号。 */
const STALE_AFTER_MS = 50_000
const STALE_TICK_MS = 5_000
/** EventSource.CLOSED：浏览器已经放弃自动重连，需要使用者显式重试。 */
const EVENT_SOURCE_CLOSED = 2

/** 推送流的最小订阅面：测试注入假流，生产用浏览器原生 EventSource。 */
export type AlertStreamEvent = { data?: string }
export type AlertEventSource = {
  addEventListener: (type: string, listener: (event: AlertStreamEvent) => void) => void
  close: () => void
  readonly readyState?: number
}
export type AlertEventSourceFactory = (url: string) => AlertEventSource

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed'

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  connecting: '连接中',
  connected: '推送已连接',
  reconnecting: '推送已断开 · 重连中',
  closed: '推送已断开',
}

const SEVERITY_LABELS: Record<string, string> = { info: '普通', warn: '警告', critical: '重要' }

/** W4 只展示 TSP 监控规则选项里与「有哪些规则可用」直接相关的四组。 */
const OPTION_GROUPS: ReadonlyArray<readonly [string, string]> = [
  ['types', '规则类型'],
  ['threshold_fields', '阈值字段'],
  ['builtin_signals', '内置信号'],
  ['custom_signals', '自定义信号'],
]

const OPTIONS_ERROR_RESULT: TspResult<TspMonitorOption> = {
  records: [],
  fetchedAt: null,
  source: TSP_ALERT_SOURCE,
  status: 'error',
  dropped: 0,
}

function defaultEventSource(url: string): AlertEventSource {
  return new EventSource(url)
}

function parseMonitorOption(record: unknown): TspMonitorOption | null {
  if (!isRecord(record)) return null
  const { group, key, label } = record
  if (typeof group !== 'string' || typeof key !== 'string' || typeof label !== 'string') return null
  return { group, key, label }
}

function readAlertEnvelope(data: string | undefined): TspResult<TspMonitorAlert> | null {
  if (data === undefined) return null
  let payload: unknown
  try {
    payload = JSON.parse(data)
  } catch {
    return null
  }
  return isTspAlertResult(payload) ? payload : null
}

function formatClock(value: number | null): string {
  if (value == null) return '—'
  return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(value)
}

export function AlertsPanel({
  symbol,
  onSelect,
  onClose,
  createEventSource = defaultEventSource,
  now = Date.now,
}: {
  /** 当前主组交易品种；A 股门控的输入。 */
  symbol: string
  onSelect: (symbol: string) => void
  onClose?: () => void
  /** 推送流工厂；只为契约测试注入假流而存在，生产走浏览器原生 EventSource。 */
  createEventSource?: AlertEventSourceFactory
  now?: () => number
}) {
  // A 股门控：TSP 监控规则只覆盖沪、深、北交易品种；其余显式「不适用」，不订阅、不回落 fixture。
  const applicable = isAShareInstrumentCode(symbol)
  const [alerts, setAlerts] = useState<TspMonitorAlert[]>([])
  const [connection, setConnection] = useState<ConnectionState>('connecting')
  const [dropped, setDropped] = useState(0)
  const [pushError, setPushError] = useState<string | null>(null)
  const [lastPushAt, setLastPushAt] = useState<number | null>(null)
  const [lastSignalAt, setLastSignalAt] = useState<number | null>(null)
  const [staleTick, setStaleTick] = useState(0)
  const [options, setOptions] = useState<TspResult<TspMonitorOption> | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    if (!applicable) return
    // 初始状态与重试处理器都已经置为 connecting；这里只建立订阅，不同步改 state。
    const source = createEventSource(ALERT_STREAM_URL)

    source.addEventListener('open', () => {
      setConnection('connected')
      setPushError(null)
      setLastSignalAt(now())
    })
    // 代理把上游 SSE 注释心跳转成显式事件；收到即证明推送链路还活着。
    source.addEventListener(TSP_ALERT_PROXY_EVENTS.heartbeat, () => {
      setConnection('connected')
      setLastSignalAt(now())
    })
    source.addEventListener(TSP_ALERT_PROXY_EVENTS.alerts, (event) => {
      setConnection('connected')
      setLastSignalAt(now())
      const envelope = readAlertEnvelope(event.data)
      if (envelope === null) {
        setPushError('告警推送返回格式无效')
        return
      }
      if (envelope.status === 'error') {
        setPushError(envelope.error ?? '告警推送失败')
        return
      }
      setPushError(null)
      setLastPushAt(envelope.fetchedAt ?? now())
      if (envelope.dropped > 0) setDropped((count) => count + envelope.dropped)
      // 重连后上游重播的历史告警命中已有去重键，不会在面板上出现第二条。
      setAlerts((current) => mergeTspAlerts(current, envelope.records))
    })
    source.addEventListener(TSP_ALERT_PROXY_EVENTS.streamError, (event) => {
      setPushError(readAlertEnvelope(event.data)?.error ?? 'TSP 告警推送已断开')
    })
    source.addEventListener('error', () => {
      setConnection(source.readyState === EVENT_SOURCE_CLOSED ? 'closed' : 'reconnecting')
    })

    return () => source.close()
  }, [applicable, createEventSource, now, retryKey])

  // 心跳停更是「连接看着在、其实没数据」的失败模式；靠定时重算把它变成可见状态。
  useEffect(() => {
    if (!applicable) return
    const timer = setInterval(() => setStaleTick((tick) => tick + 1), STALE_TICK_MS)
    return () => clearInterval(timer)
  }, [applicable])

  useEffect(() => {
    if (!applicable) return
    const controller = new AbortController()
    fetch(MONITOR_OPTIONS_URL, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const body: unknown = await response.json()
        if (!isTspResult<TspMonitorOption>(body, parseMonitorOption)) throw new Error('代理返回格式无效')
        setOptions(body)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setOptions(OPTIONS_ERROR_RESULT)
      })
    return () => controller.abort()
  }, [applicable, retryKey])

  const stalled = useMemo(
    () => connection === 'connected' && lastSignalAt !== null && now() - lastSignalAt > STALE_AFTER_MS,
    // staleTick 只负责把这次重算叫起来：挂钟走了，但没有任何推送事件到达。
    [connection, lastSignalAt, now, staleTick],
  )
  const groups = useMemo(() => groupTspAlerts(alerts), [alerts])
  const optionSummary = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const option of options?.records ?? []) counts[option.group] = (counts[option.group] ?? 0) + 1
    return OPTION_GROUPS.map(([group, label]) => ({ label, count: counts[group] ?? 0 }))
  }, [options])

  const broken = connection === 'closed' || connection === 'reconnecting' || pushError !== null
  const dataStatus = broken ? 'error' : dropped > 0 ? 'partial' : alerts.length === 0 ? 'empty' : 'ok'
  const dataLabel = broken ? '错误' : dropped > 0 ? '部分数据' : alerts.length === 0 ? '暂无告警' : '已更新'

  // 非 A 股交易品种：只渲染显式「不适用」，不订阅推送、不读规则选项、不展示任何告警。
  if (!applicable) {
    return (
      <PanelShell
        icon="notifications_active"
        title="告警 ALRT"
        hint="TSP 监控推送"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={<span className={`${styles.statusBadge} ${styles['status-error']}`}>不适用</span>}
      >
        <div className={styles.state} role="status">
          <strong>不适用于当前交易品种</strong>
          <span>
            {symbol.trim() || '—'} 不属于 A 股（沪、深、北）；本面板只订阅 TSP 的 A 股监控告警，未显示本地 fixture。
          </span>
        </div>
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="notifications_active"
      title="告警 ALRT"
      hint={`${alerts.length} 条告警`}
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={
        <>
          <span className={`${styles.statusBadge} ${broken || stalled ? styles['status-error'] : styles['status-ok']}`}>
            {stalled ? '推送停滞' : CONNECTION_LABELS[connection]}
          </span>
          <span className={`${styles.statusBadge} ${styles[`status-${dataStatus}`]}`}>{dataLabel}</span>
        </>
      }
    >
      <div className={styles.sourceLine}>
        <span>{TSP_ALERT_SOURCE}</span>
        <span>
          最后推送 {formatClock(lastPushAt)} · 心跳 {formatClock(lastSignalAt)}
        </span>
      </div>

      <div className={styles.options}>
        {options?.status === 'error' ? (
          <span>监控规则选项暂不可用（规则仍由 TSP 侧定义与求值）</span>
        ) : (
          <>
            <span>可用规则</span>
            {optionSummary.map((entry) => (
              <span key={entry.label} className={styles.optionChip}>
                {entry.label} {entry.count}
              </span>
            ))}
          </>
        )}
      </div>

      {(connection === 'closed' || pushError !== null) && (
        <div className={styles.state} role="alert">
          <strong>告警推送已断开</strong>
          <span>{pushError ?? '浏览器已停止自动重连。'}未显示本地 fixture，盘中信号可能已经漏收。</span>
          <button
            type="button"
            className="md-button md-button-tonal no-drag"
            onClick={() => {
              setPushError(null)
              setConnection('connecting')
              setRetryKey((key) => key + 1)
            }}
          >
            重新订阅
          </button>
        </div>
      )}
      {connection === 'reconnecting' && pushError === null && (
        <div className={styles.warning} role="alert">
          告警推送已断开，正在重连；重连期间的信号可能漏收。
        </div>
      )}
      {stalled && !broken && (
        <div className={styles.warning} role="alert">
          已超过 {Math.round(STALE_AFTER_MS / 1_000)} 秒没有收到推送心跳，连接可能已经停更。
        </div>
      )}
      {dropped > 0 && (
        <div className={styles.warning} role="status">
          已丢弃 {dropped} 条非法监控告警记录（缺少上游主键、规则类型或非 A 股交易品种）。
        </div>
      )}
      {alerts.length === 0 && !broken && <div className={styles.state}>当前没有告警</div>}

      {alerts.length > 0 && (
        <div className={styles.list}>
          {groups.map((group) => (
            <section key={group.category} className={styles.group} aria-label={`${group.label}告警`}>
              <div className={styles.groupHeader}>
                <h3>{group.label}</h3>
                <span className="signal-badge">{group.alerts.length} 条</span>
              </div>
              {group.alerts.map((alert) => (
                <button
                  key={alert.key}
                  type="button"
                  className={`${styles.alert} no-drag`}
                  disabled={alert.symbol === undefined}
                  title={alert.symbol === undefined ? '市场级告警没有对应交易品种' : `切换主组至 ${alert.symbol}`}
                  onClick={() => {
                    if (alert.symbol !== undefined) onSelect(alert.symbol)
                  }}
                >
                  <span className={styles.alertHead}>
                    <span className="cell-symbol">{alert.symbol ?? '全市场'}</span>
                    {alert.name !== undefined && <span className="cell-name">{alert.name}</span>}
                    {alert.severity !== undefined && (
                      <span className={styles.severity}>{SEVERITY_LABELS[alert.severity] ?? alert.severity}</span>
                    )}
                    {alert.category === 'other' && <span className={styles.severity}>上游类型 {alert.source}</span>}
                    <span className={styles.time}>{formatClock(alert.ts)}</span>
                  </span>
                  <span className={styles.alertBody}>
                    <span className={styles.rule}>{alert.rule}</span>
                    {alert.changePct !== undefined && <span className={styles.metric}>{(alert.changePct * 100).toFixed(2)}%</span>}
                    {alert.price !== undefined && <span className={styles.metric}>{alert.price}</span>}
                  </span>
                  {alert.message !== undefined && <span className={styles.message}>{alert.message}</span>}
                  {alert.signals !== undefined && (
                    <span className={styles.signals}>
                      {alert.signals.map((signal) => (
                        <span key={signal} className={styles.optionChip}>
                          {signal}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ALERTS_SPEC: PanelSpec<'alerts'> = {
  type: 'alerts',
  component: AlertsPanel,
  meta: {
    label: '告警',
    icon: 'notifications_active',
    w: 6,
    h: 7,
    minW: 3,
    minH: 4,
    // TSP 是个人维护的研究数据服务，不是官方行情源：推送为真但不声称 LIVE 行情。
    lane: { tier: 'WARM', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['ALRT'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
