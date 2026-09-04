'use client'

import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import {
  createDataManagementHttpClient,
  type DataAction,
  type DataExtensions,
  type DataManagementClient,
  type DataOverview,
  type DataSchemaField,
  type DataSchemaTable,
  type EndpointRegistry,
  type PipelineJob,
} from '@/lib/data-management-client'
import { dataClearConfirmation, type JsonRecord } from '@/lib/data-management'
import { Card, ConfirmDialog, Metric, ScheduleEditor, StatusBadge } from './data-management-primitives'
import { AdvancedOperations } from './data-management-advanced'
import { EndpointDialog, ExtensionManagementDialog, JobDetailsDialog, PullTypesDialog, RepairDialog } from './data-management-flows'
import { CapabilityRouting } from './capability-routing'
import { humanizeKey } from './data-management-formatters'
import type { DataCapabilityMatrix, DataProviderPreferenceKey, DataProviderPreferences } from '@/lib/data-management'

type LoadState = 'loading' | 'available' | 'partial' | 'unavailable'
type ActionType = DataAction['type']

const VISIBILITY_KEY = 'katanaview.settings.data-management.visible-cards.v1'

const CARD_DEFINITIONS = [
  ['service', '服务状态'],
  ['realtime', '实时行情'],
  ['schedule', '盘前 / 盘后调度'],
  ['storage', '存储统计'],
  ['profile', '数据画像'],
  ['routing', '能力路由'],
  ['operations', '数据操作'],
  ['advanced', '高级数据操作'],
  ['range', '数据范围与历史'],
  ['endpoint', '登记端点'],
  ['extensions', '扩展数据'],
  ['history', '同步历史'],
  ['danger', '清除数据'],
] as const

type CardId = (typeof CARD_DEFINITIONS)[number][0]

function objectValue(value: unknown): JsonRecord | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  return value as JsonRecord
}

function pick(source: unknown, ...paths: string[]): unknown {
  for (const path of paths) {
    let current: unknown = source
    for (const segment of path.split('.')) {
      const object = objectValue(current)
      if (!object || !(segment in object)) {
        current = undefined
        break
      }
      current = object[segment]
    }
    if (current !== undefined && current !== null && current !== '') return current
  }
  return undefined
}

function displayValue(value: unknown, fallback = '—'): string {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value === 'boolean') return value ? '已启用' : '已停用'
  if (typeof value === 'number') return new Intl.NumberFormat('zh-CN').format(value)
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((item) => displayValue(item, '')).filter(Boolean).join('、') || fallback
  const object = objectValue(value)
  if (object) {
    const hour = typeof object.hour === 'number' ? object.hour : undefined
    const minute = typeof object.minute === 'number' ? object.minute : undefined
    if (hour !== undefined && minute !== undefined) return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    return Object.entries(object)
      .slice(0, 4)
      .map(([key, item]) => `${humanizeKey(key)} ${displayValue(item, '')}`)
      .join(' · ') || fallback
  }
  return String(value)
}


function formatBytes(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let amount = value
  let unit = 0
  while (amount >= 1024 && unit < units.length - 1) {
    amount /= 1024
    unit += 1
  }
  return `${amount.toFixed(amount >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

function formatTimestamp(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

function compactPairs(value: unknown, limit = 12): Array<[string, string]> {
  const object = objectValue(value)
  if (!object) return []
  return Object.entries(object)
    .filter(([, item]) => item !== undefined && item !== null && typeof item !== 'object')
    .slice(0, limit)
    .map(([key, item]) => [humanizeKey(key), displayValue(item)])
}


function statusLabel(state: LoadState): string {
  if (state === 'available') return 'AVAILABLE · 服务可用'
  if (state === 'partial') return 'PARTIAL · 部分降级'
  if (state === 'unavailable') return 'UNAVAILABLE · 服务不可用'
  return 'LOADING · 正在连接'
}


export function DataManagementPage() {
  const client = useMemo<DataManagementClient>(() => createDataManagementHttpClient({ fetcher: globalThis.fetch.bind(globalThis) }), [])
  const [overview, setOverview] = useState<DataOverview | null>(null)
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [loadError, setLoadError] = useState('')
  const [activeAction, setActiveAction] = useState<ActionType | null>(null)
  const [announcement, setAnnouncement] = useState('正在加载数据管理状态')
  const [hiddenCards, setHiddenCards] = useState<Set<CardId>>(new Set())
  const [visibilityReady, setVisibilityReady] = useState(false)
  const [realtimeEnabled, setRealtimeEnabled] = useState(false)
  const [quoteInterval, setQuoteInterval] = useState(3)
  const [pullIndex, setPullIndex] = useState(false)
  const [pullEtf, setPullEtf] = useState(false)
  const [extendValue, setExtendValue] = useState(6)
  const [extendUnit, setExtendUnit] = useState<'month' | 'year'>('month')
  const [endpointUrl, setEndpointUrl] = useState('')
  const [registeredEndpoints, setRegisteredEndpoints] = useState<EndpointRegistry | null>(null)
  const [endpointLoadError, setEndpointLoadError] = useState('')
  const [capabilityMatrix, setCapabilityMatrix] = useState<DataCapabilityMatrix | null>(null)
  const [capabilityLoading, setCapabilityLoading] = useState(true)
  const [capabilityLoadError, setCapabilityLoadError] = useState('')
  const [endpointResult, setEndpointResult] = useState<JsonRecord | null>(null)
  const [extensionToRun, setExtensionToRun] = useState<DataExtensions['items'][number] | null>(null)
  const [extensionList, setExtensionList] = useState<DataExtensions['items']>([])
  const [clearArmed, setClearArmed] = useState(false)
  const [clearPhrase, setClearPhrase] = useState('')
  const [pullTypesOpen, setPullTypesOpen] = useState(false)
  const [repairOpen, setRepairOpen] = useState(false)
  const [extensionOpen, setExtensionOpen] = useState(false)
  const [endpointOpen, setEndpointOpen] = useState(false)
  const [jobDetail, setJobDetail] = useState<PipelineJob | null>(null)
  const [jobDetailLoading, setJobDetailLoading] = useState(false)
  const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
  const [stopJobId, setStopJobId] = useState('')
  const loadOverview = useCallback(async (announce = false) => {
    try {
      const next = await client.getOverview()
      const missing = ['dataStatus', 'intradayStatus', 'jobs', 'preferences', 'capabilities', 'extensions', 'regimeCoverage'].filter(
        (key) => next[key as keyof DataOverview] == null,
      )
      setOverview(next)
      setExtensionList(next.extensions?.items ?? [])
      setLoadError('')
      setLoadState(next.warnings.length > 0 || missing.length > 0 ? 'partial' : 'available')
      setAnnouncement(next.warnings.length > 0 || missing.length > 0 ? `状态已更新，${next.warnings.length + missing.length} 项服务降级` : '状态已更新，数据服务可用')
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法连接数据管理服务'
      setLoadError(message)
      setLoadState('unavailable')
      setAnnouncement(`数据管理服务不可用：${message}`)
    }
  }, [client])

  const loadEndpoints = useCallback(async () => {
    try {
      setRegisteredEndpoints(await client.listEndpoints())
      setEndpointLoadError('')
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法读取端点登记表'
      setRegisteredEndpoints(null)
      setEndpointLoadError(message)
    }
  }, [client])

  const loadCapabilityMatrix = useCallback(async () => {
    setCapabilityLoading(true)
    try {
      setCapabilityMatrix(await client.getCapabilityMatrix())
      setCapabilityLoadError('')
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法读取能力路由矩阵'
      setCapabilityLoadError(message)
    } finally {
      setCapabilityLoading(false)
    }
  }, [client])

  useEffect(() => {
    queueMicrotask(() => {
      void Promise.all([loadOverview(), loadEndpoints(), loadCapabilityMatrix()])
    })
  }, [loadCapabilityMatrix, loadEndpoints, loadOverview])

  useEffect(() => {
    if (!endpointUrl && registeredEndpoints?.endpoints[0]) {
      queueMicrotask(() => setEndpointUrl(registeredEndpoints.endpoints[0].url))
    }
  }, [endpointUrl, registeredEndpoints])

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const stored = window.localStorage.getItem(VISIBILITY_KEY)
        if (stored) {
          const visible = new Set(JSON.parse(stored) as CardId[])
          setHiddenCards(new Set(CARD_DEFINITIONS.map(([id]) => id).filter((id) => !visible.has(id))))
        }
      } catch {
        setHiddenCards(new Set())
      } finally {
        setVisibilityReady(true)
      }
    })
  }, [])

  useEffect(() => {
    if (!visibilityReady) return
    const visible = CARD_DEFINITIONS.map(([id]) => id).filter((id) => !hiddenCards.has(id))
    window.localStorage.setItem(VISIBILITY_KEY, JSON.stringify(visible))
  }, [hiddenCards, visibilityReady])

  useEffect(() => {
    if (!overview) return
    queueMicrotask(() => {
      const realtime = pick(overview, 'preferences.realtime_quotes_enabled', 'intradayStatus.realtime_quotes_enabled', 'intradayStatus.enabled')
      const interval = Number(pick(overview, 'preferences.quote_interval', 'preferences.quote_interval_seconds', 'intradayStatus.poll_interval', 'intradayStatus.interval'))
      const index = pick(overview, 'preferences.pipeline_pull_index')
      const etf = pick(overview, 'preferences.pipeline_pull_etf')
      if (typeof realtime === 'boolean') setRealtimeEnabled(realtime)
      if (Number.isFinite(interval) && interval >= 0.5 && interval <= 60) setQuoteInterval(interval)
      if (typeof index === 'boolean') setPullIndex(index)
      if (typeof etf === 'boolean') setPullEtf(etf)
    })
  }, [overview])


  const postAction = useCallback(
    async (action: DataAction, successMessage: string, onResult?: (payload: JsonRecord) => void): Promise<boolean> => {
      setActiveAction(action.type)
      setAnnouncement(`正在执行：${successMessage}`)
      try {
        const payload = await client.execute(action)
        onResult?.(payload)
        setAnnouncement(typeof payload.message === 'string' ? payload.message : successMessage)
        await loadOverview(false)
        return true
      } catch (error) {
        const message = error instanceof Error ? error.message : '操作失败'
        setAnnouncement(`${successMessage}失败：${message}`)
        return false
      } finally {
        setActiveAction(null)
      }
    },
    [client, loadOverview],
  )
  const routeCapability = useCallback(
    async (field: DataProviderPreferenceKey, provider: string) => {
      const succeeded = await postAction(
        { type: 'setDataProviders', providers: { [field]: provider } as DataProviderPreferences },
        `${field} 已切换至 ${provider}`,
      )
      if (succeeded) await loadCapabilityMatrix()
    },
    [loadCapabilityMatrix, postAction],
  )

  const extensions = extensionList
  const history = overview?.jobs?.jobs ?? []
  const activeJobId = overview?.jobs?.active_id ?? null
  const activeJob = useMemo(
    () => history.find((job) => job.id === activeJobId) ?? null,
    [activeJobId, history],
  )
  const canCancelActiveJob = Boolean(
    activeJobId &&
      activeJob !== null &&
      typeof activeJob.status === 'string' &&
      ['running', 'pending', 'queued'].includes(activeJob.status),
  )
  const dataStatus = overview?.dataStatus
  const intradayStatus = overview?.intradayStatus
  const preferences = overview?.preferences
  const regimeCoverage = overview?.regimeCoverage
  const capabilities = overview?.capabilities
  const earliest = String(
    pick(
      dataStatus,
      'daily.earliest_date',
      'enriched.earliest_date',
      'index_daily.earliest_date',
      'etf_daily.earliest_date',
      'regimeCoverage.earliest_date',
      'regimeCoverage.earliest',
      'checked_at',
    ) || pick(regimeCoverage, 'earliest_date') || ''
  ) as string
  const latest = String(
    pick(
      dataStatus,
      'daily.latest_date',
      'enriched.latest_date',
      'index_daily.latest_date',
      'etf_daily.latest_date',
      'regimeCoverage.latest_date',
      'regimeCoverage.latest',
    ) || pick(regimeCoverage, 'latest_date') ||
      '',
  )
  const effectiveState = loadState
  const providerState = displayValue(pick(preferences, 'daily_data_provider', 'data_provider', 'provider'), '未报告')
  const permissionState = (() => {
    const permission = pick(preferences, 'permission_enabled')
    if (typeof permission === 'boolean') return permission ? '已授权' : '未授权'
    const intradayEnabled = pick(intradayStatus, 'enabled', 'running')
    if (typeof intradayEnabled === 'boolean') return intradayEnabled ? '实时通道可用' : '实时通道关闭'
    return '未报告'
  })()
  const freshnessState = formatTimestamp(pick(dataStatus, 'checked_at', 'last_update', 'updated_at'))
  const provenanceState = displayValue(capabilities?.label ?? pick(preferences, 'provenance'), '未报告')
  const realtimeAllowed = pick(intradayStatus, 'realtime_allowed')
  const realtimeStatus = (() => {
    if (pick(intradayStatus, 'running') === true) return 'running'
    if (pick(intradayStatus, 'final_sync_done') === true) return 'available'
    if (pick(intradayStatus, 'enabled') === false) return 'disabled'
    if (pick(intradayStatus, 'paused') === true) return 'paused'
    return 'partial'
  })()
  const allWarnings = useMemo(
    () => [
      ...(overview?.warnings ?? []),
      ...(endpointLoadError ? [`端点加载：${endpointLoadError}`] : []),
      ...(capabilityLoadError ? [`能力路由：${capabilityLoadError}`] : []),
    ],
    [capabilityLoadError, endpointLoadError, overview?.warnings],
  )
  const instrumentsSchedule = pick(preferences, 'instruments_schedule')
  const pipelineSchedule = pick(preferences, 'pipeline_schedule')
  const dbSize = (() => {
    const direct = pick(dataStatus?.storage, 'total_size_mb', 'database_size', 'db_size')
    if (typeof direct === 'number' && Number.isFinite(direct)) return direct
    return undefined
  })()
  const recordCount = pick(dataStatus, 'daily.rows', 'instruments.rows', 'minute.rows', 'named')

  const profilePairs = useMemo(() => compactPairs(overview?.regimeCoverage ?? overview?.dataStatus ?? overview?.capabilities, 12), [overview])
  const selectedEndpoint = useMemo(
    () => registeredEndpoints?.endpoints.find((endpoint) => endpoint.url === endpointUrl),
    [endpointUrl, registeredEndpoints],
  )
  const setCardVisible = useCallback((id: CardId, visible: boolean) => {
    setHiddenCards((current) => {
      const next = new Set(current)
      if (visible) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const storagePairs = useMemo(() => compactPairs(pick(overview, 'dataStatus.storage', 'dataStatus.statistics', 'dataStatus.stats') ?? overview?.dataStatus, 10), [overview])


  function hideCard(id: string) {
    const definition = CARD_DEFINITIONS.find(([cardId]) => cardId === id)
    if (!definition) return
    const [cardId, title] = definition
    setCardVisible(cardId, false)
    setAnnouncement(`已隐藏${title}卡片，可在页面显示中恢复`)
  }

  async function submitEndpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await postAction({ type: 'testEndpoint', url: endpointUrl }, '端点测速完成', (payload) => {
      setEndpointResult(payload)
    })
  }

  async function openJobDetails(id: string) {
    setJobDetailLoading(true)
    try {
      setJobDetail(await client.getPipelineJob(id))
    } catch (error) {
      setAnnouncement(`同步任务详情读取失败：${error instanceof Error ? error.message : '未知错误'}`)
    } finally {
      setJobDetailLoading(false)
    }
  }
  async function openExtensionManager() {
    setExtensionOpen(true)
    try {
      setExtensionList((await client.listExtensions()).items)
    } catch (error) {
      setAnnouncement(`扩展列表读取失败：${error instanceof Error ? error.message : '未知错误'}`)
    }
  }

  async function executeExtensionAction(action: DataAction, message: string) {
    const succeeded = await postAction(action, message)
    if (succeeded) {
      try {
        setExtensionList((await client.listExtensions()).items)
      } catch {
        // The action already succeeded; keep the last known list and let refresh recover it.
      }
    }
    return succeeded
  }

  async function loadSchema(table: DataSchemaTable): Promise<DataSchemaField[]> {
    try {
      return await client.getSchema(table)
    } catch (error) {
      setAnnouncement(`字段说明读取失败：${error instanceof Error ? error.message : '未知错误'}`)
      return []
    }
  }

  function scrollToCard(id: CardId | 'visibility') {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    const selector = id === 'visibility' ? '#visibility' : `[data-card="${id}"]`
    document.querySelector<HTMLElement>(selector)?.scrollIntoView({ behavior, block: 'start' })
  }

  return (
    <main className="dm-page">
      <div className="dm-live-region" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <header className="dm-page-header">
        <div className="dm-heading-block">
          <nav aria-label="面包屑" className="dm-breadcrumb">
            <a href="/settings">设置</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">数据管理</span>
          </nav>
          <div className="dm-title-row">
            <div>
              <span className="dm-eyebrow">OPS / SETTINGS</span>
              <h1>数据管理</h1>
            </div>
            <StatusBadge value={effectiveState} label={statusLabel(effectiveState)} />
          </div>
          <p className="dm-page-summary">查看本地市场数据状态、调度和覆盖范围；高风险写操作保持显式确认。</p>
        </div>
        <div className="dm-header-meta" aria-label="数据服务元信息">
          <span>API {overview?.version ?? '—'}</span>
          <span>获取 {formatTimestamp(overview?.fetchedAt)}</span>
          <button className="dm-button dm-button--quiet" type="button" onClick={() => void Promise.all([loadOverview(true), loadEndpoints(), loadCapabilityMatrix()])} disabled={loadState === 'loading'}>
            刷新状态
          </button>
        </div>
      </header>
      <nav className="dm-toolbar" aria-label="数据操作">
        <button className="dm-toolbar-button dm-toolbar-button--primary" type="button" disabled={activeAction === 'sync' || loadState === 'unavailable'} onClick={() => void postAction({ type: 'sync' }, '数据同步已提交')}>
          立即同步
        </button>
        <button
          className="dm-toolbar-button"
          type="button"
          disabled={loadState === 'unavailable' || !canCancelActiveJob || activeAction === 'cancelPipelineJob'}
          onClick={() => {
            if (activeJobId) {
              setStopJobId(activeJobId)
              setStopConfirmOpen(true)
            }
          }}
        >
          停止同步
        </button>
        <button className="dm-toolbar-button" type="button" disabled={loadState === 'unavailable'} onClick={() => setPullTypesOpen(true)}>数据范围</button>
        <button className="dm-toolbar-button" type="button" disabled={loadState === 'unavailable'} onClick={() => setRepairOpen(true)}>修正数据</button>
        <button className="dm-toolbar-button" type="button" disabled={loadState === 'unavailable'} onClick={() => void openExtensionManager()}>扩展数据</button>
        <button className="dm-toolbar-button" type="button" disabled={!registeredEndpoints || loadState === 'unavailable'} onClick={() => setEndpointOpen(true)}>测试端点</button>
        <button className="dm-toolbar-button" type="button" onClick={() => scrollToCard('visibility')}>页面设置</button>
        <button className="dm-toolbar-button dm-toolbar-button--danger" type="button" disabled={loadState === 'unavailable'} onClick={() => { setClearArmed(true); setAnnouncement('清除数据已进入第二次确认') }}>
          清除数据
        </button>
      </nav>

      <section id="visibility" className="dm-visibility" aria-labelledby="dm-visibility-title">
        <div className="dm-visibility-heading">
          <div>
            <span className="dm-eyebrow">本机持久化</span>
            <h2 id="dm-visibility-title">页面显示</h2>
          </div>
          <span>{CARD_DEFINITIONS.length - hiddenCards.size}/{CARD_DEFINITIONS.length} 张卡片</span>
        </div>
        <div className="dm-visibility-options">
          {CARD_DEFINITIONS.map(([id, label]) => (
            <label key={id} className="dm-check">
              <input type="checkbox" checked={!hiddenCards.has(id)} onChange={(event) => setCardVisible(id, event.currentTarget.checked)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </section>

      {loadState === 'unavailable' ? (
        <div className="dm-banner dm-banner--error" role="alert">
          <div>
            <strong>数据管理服务不可用</strong>
            <span>{loadError || '请求未完成。远程操作已停用，本地卡片显示偏好仍可使用。'}</span>
          </div>
          <button className="dm-button dm-button--quiet" type="button" onClick={() => void loadOverview(true)}>
            重试连接
          </button>
        </div>
      ) : null}

      {effectiveState === 'partial' ? (
        <div className="dm-banner dm-banner--warning" role="status">
          <div>
            <strong>服务部分降级</strong>
            <span>可用数据继续显示；缺失分区不会伪装成成功状态。</span>
          </div>
          <span>{(overview?.warnings.length ?? 0) + (endpointLoadError ? 1 : 0)} 项上游警告</span>
        </div>
      ) : null}

      <div className="dm-grid">
        <Card id="service" title="服务状态" eyebrow="HEALTH" hidden={hiddenCards.has('service')} onHide={hideCard}>
          <dl className="dm-metric-grid">
            <Metric label="服务" value={<StatusBadge value={effectiveState} label={statusLabel(effectiveState)} />} strong />
            <Metric label="提供方" value={providerState} />
            <Metric label="权限" value={permissionState} />
            <Metric label="新鲜度" value={freshnessState} />
            <Metric label="来源" value={provenanceState} />
            <Metric label="实时行情" value={<StatusBadge value={realtimeStatus} />} />
            <Metric label="数据 API" value={overview?.version ?? '—'} />
            <Metric label="最近获取" value={formatTimestamp(overview?.fetchedAt)} />
          </dl>
          {allWarnings.length ? (
            <div className="dm-warning-list" aria-label="降级说明">
              {allWarnings.map((warning, index) => (
                <div key={`${warning}-${index}`}><span>PARTIAL</span><p>{warning}</p></div>
              ))}
            </div>
          ) : (
            <p className="dm-inline-note">当前聚合请求未报告上游警告。</p>
          )}
        </Card>

        <Card id="realtime" title="实时行情" eyebrow="INTRADAY" hidden={hiddenCards.has('realtime')} onHide={hideCard}>
          <div className="dm-control-stack">
            <label className="dm-switch-row">
              <span className="dm-field-copy">
                <strong>实时行情轮询</strong>
                <span>能力状态：{displayValue(realtimeAllowed, '未报告')}</span>
              </span>
              <span className="dm-switch-control">
                <input
                  type="checkbox"
                  role="switch"
                  checked={realtimeEnabled}
                  disabled={activeAction === 'setRealtime' || realtimeAllowed === false || loadState === 'unavailable'}
                  onChange={(event) => {
                    const enabled = event.currentTarget.checked
                    setRealtimeEnabled(enabled)
                    void postAction({ type: 'setRealtime', enabled }, enabled ? '已启用实时行情' : '已停用实时行情')
                  }}
                />
                <span>{realtimeEnabled ? '已启用' : '已停用'}</span>
              </span>
            </label>
            <form
              className="dm-inline-form"
              onSubmit={(event) => {
                event.preventDefault()
                void postAction({ type: 'setQuoteInterval', interval: quoteInterval }, `轮询间隔已设为 ${quoteInterval} 秒`)
              }}
            >
              <label>
                <span>轮询间隔</span>
                <span className="dm-input-with-unit">
                  <input
                    type="number"
                    min="0.5"
                    max="60"
                    step="0.5"
                    value={quoteInterval}
                    onChange={(event) => setQuoteInterval(event.currentTarget.valueAsNumber)}
                    disabled={loadState === 'unavailable'}
                  />
                  <span>秒</span>
                </span>
              </label>
              <button className="dm-button dm-button--quiet" type="submit" disabled={activeAction === 'setQuoteInterval' || !Number.isFinite(quoteInterval)}>
                应用
              </button>
            </form>
            <dl className="dm-compact-kv">
              {compactPairs(overview?.intradayStatus, 6).map(([label, value]) => <Metric key={label} label={label} value={value} />)}
            </dl>
          </div>
        </Card>

        <Card id="schedule" title="盘前 / 盘后调度" eyebrow="SCHEDULE" hidden={hiddenCards.has('schedule')} onHide={hideCard}>
          <ScheduleEditor
            label="盘前证券清单"
            hint="交易开始前同步证券、指数和 ETF 清单"
            schedule="instruments"
            value={instrumentsSchedule}
            pending={activeAction === 'setSchedule'}
            onSave={(schedule, hour, minute) => postAction({ type: 'setSchedule', schedule, hour, minute }, `盘前调度已设为 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`).then(() => undefined)}
          />
          <ScheduleEditor
            label="盘后数据流水线"
            hint="收盘后执行日线、因子和 Enriched 更新"
            schedule="pipeline"
            value={pipelineSchedule}
            pending={activeAction === 'setSchedule'}
            onSave={(schedule, hour, minute) => postAction({ type: 'setSchedule', schedule, hour, minute }, `盘后调度已设为 ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`).then(() => undefined)}
          />
          <form
            className="dm-pull-types"
            onSubmit={(event) => {
              event.preventDefault()
              void postAction({ type: 'setPullTypes', aShare: true, index: pullIndex, etf: pullEtf }, '数据范围偏好已保存')
            }}
          >
            <span className="dm-field-copy"><strong>流水线拉取范围</strong><span>A 股基础数据始终开启</span></span>
            <div className="dm-pull-options">
              <label className="dm-check"><input type="checkbox" checked readOnly disabled /><span>A 股</span></label>
              <label className="dm-check"><input type="checkbox" checked={pullIndex} onChange={(event) => setPullIndex(event.currentTarget.checked)} /><span>指数</span></label>
              <label className="dm-check"><input type="checkbox" checked={pullEtf} onChange={(event) => setPullEtf(event.currentTarget.checked)} /><span>ETF</span></label>
              <button className="dm-button dm-button--quiet" type="submit" disabled={activeAction === 'setPullTypes' || loadState === 'unavailable'}>保存</button>
            </div>
          </form>
        </Card>

        <Card id="storage" title="存储统计" eyebrow="LOCAL STORAGE" hidden={hiddenCards.has('storage')} onHide={hideCard}>
          <dl className="dm-metric-grid">
            <Metric label="数据库大小" value={dbSize === undefined ? displayValue(pick(overview, 'dataStatus.database_size', 'dataStatus.db_size')) : formatBytes(dbSize)} strong />
            <Metric label="总记录数" value={displayValue(recordCount)} strong />
            {storagePairs.slice(0, 6).map(([label, value]) => <Metric key={label} label={label} value={value} />)}
          </dl>
          <button className="dm-button dm-button--quiet" type="button" disabled={activeAction === 'refreshCache' || loadState === 'unavailable'} onClick={() => void postAction({ type: 'refreshCache' }, '存储统计缓存已刷新')}>
            刷新统计缓存
          </button>
        </Card>

        <Card id="profile" title="数据画像" eyebrow="COVERAGE" hidden={hiddenCards.has('profile')} onHide={hideCard}>
          {profilePairs.length ? (
            <dl className="dm-profile-list">
              {profilePairs.map(([label, value]) => <Metric key={label} label={label} value={value} />)}
            </dl>
          ) : (
            <div className="dm-empty"><strong>EMPTY · 暂无画像</strong><span>服务未返回可展示的数据覆盖指标。</span></div>
          )}
        </Card>

        <Card id="routing" title="能力路由" eyebrow="CAPABILITY MATRIX" hidden={hiddenCards.has('routing')} onHide={hideCard}>
          <CapabilityRouting
            matrix={capabilityMatrix}
            loading={capabilityLoading}
            error={capabilityLoadError}
            pending={activeAction === 'setDataProviders'}
            onRetry={() => void loadCapabilityMatrix()}
            onRoute={routeCapability}
          />
        </Card>

        <Card id="operations" title="数据操作" eyebrow="RUN NOW" hidden={hiddenCards.has('operations')} onHide={hideCard}>
          <div className="dm-action-list">
            <div className="dm-action-row">
              <div className="dm-field-copy"><strong>立即同步</strong><span>执行完整数据流水线；已有后台任务由服务端决定是否排队。</span></div>
              <button className="dm-button dm-button--primary" type="button" disabled={activeAction === 'sync' || loadState === 'unavailable'} onClick={() => void postAction({ type: 'sync' }, '数据同步已提交')}>{activeAction === 'sync' ? '提交中…' : '立即同步'}</button>
            </div>
            <div className="dm-action-row">
              <div className="dm-field-copy">
                <strong>停止同步</strong>
                <span>任务运行中时可提交停止信号，任务会尽快退出并保留已写入数据。</span>
              </div>
              <button
                className="dm-button dm-button--quiet"
                type="button"
                disabled={loadState === 'unavailable' || !canCancelActiveJob || activeAction === 'cancelPipelineJob'}
                onClick={() => {
                  if (activeJobId) {
                    setStopJobId(activeJobId)
                    setStopConfirmOpen(true)
                  }
                }}
              >
                {activeAction === 'cancelPipelineJob' ? '提交中…' : '停止同步'}
              </button>
            </div>
            <div className="dm-action-row">
              <div className="dm-field-copy"><strong>Enriched 重算</strong><span>从现有基础数据重新生成增强字段，不清除原始数据。</span></div>
              <button className="dm-button dm-button--quiet" type="button" disabled={activeAction === 'rebuildEnriched' || loadState === 'unavailable'} onClick={() => void postAction({ type: 'rebuildEnriched' }, 'Enriched 重算已提交')}>{activeAction === 'rebuildEnriched' ? '提交中…' : '开始重算'}</button>
            </div>
          </div>
        </Card>
        <Card id="advanced" title="高级数据操作" eyebrow="ADVANCED" hidden={hiddenCards.has('advanced')} onHide={hideCard}>
          <AdvancedOperations
            preferences={overview?.preferences ?? null}
            pending={activeAction}
            loadState={loadState}
            onExecute={postAction}
            onSchema={loadSchema}
          />
        </Card>
        <Card id="range" title="数据范围与历史" eyebrow="HISTORY" hidden={hiddenCards.has('range')} onHide={hideCard}>
          <dl className="dm-range-summary">
            <Metric label="最早数据" value={earliest} strong />
            <Metric label="最新数据" value={latest} strong />
          </dl>
          <form
            className="dm-range-form"
            onSubmit={(event) => {
              event.preventDefault()
              void postAction({ type: 'extendHistory', value: extendValue, unit: extendUnit }, `历史扩展 ${extendValue} ${extendUnit === 'month' ? '个月' : '年'}已提交`)
            }}
          >
            <div className="dm-field-copy"><strong>历史扩展</strong><span>在现有最早日期之前补齐更长区间。</span></div>
            <label><span>数量</span><input type="number" min="1" max={extendUnit === 'year' ? 10 : 36} value={extendValue} onChange={(event) => setExtendValue(event.currentTarget.valueAsNumber)} /></label>
            <label><span>单位</span><select value={extendUnit} onChange={(event) => setExtendUnit(event.currentTarget.value as 'month' | 'year')}><option value="month">月</option><option value="year">年</option></select></label>
            <button className="dm-button dm-button--quiet" type="submit" disabled={activeAction === 'extendHistory' || loadState === 'unavailable'}>扩展历史</button>
          </form>
        </Card>

        <Card id="endpoint" title="登记端点测速" eyebrow="CONNECTIVITY" hidden={hiddenCards.has('endpoint')} onHide={hideCard}>
          {registeredEndpoints ? (
            <>
              <form className="dm-endpoint-form" onSubmit={submitEndpoint}>
                <label>
                  <span>已登记 HTTPS 端点</span>
                  <select value={endpointUrl} onChange={(event) => setEndpointUrl(event.currentTarget.value)} required>
                    {registeredEndpoints.endpoints.map((endpoint) => (
                      <option key={endpoint.id} value={endpoint.url}>{endpoint.label} · {endpoint.region}</option>
                    ))}
                  </select>
                </label>
                <button className="dm-button dm-button--quiet" type="submit" disabled={activeAction === 'testEndpoint' || loadState === 'unavailable' || !selectedEndpoint}>{activeAction === 'testEndpoint' ? '测速中…' : '开始测速'}</button>
              </form>
              <dl className="dm-endpoint-meta">
                <Metric label="登记表版本" value={registeredEndpoints.version} />
                <Metric label="来源" value={registeredEndpoints.source} />
                <Metric label="健康路径" value={registeredEndpoints.healthPath} />
                <Metric label="测速轮次" value={registeredEndpoints.testRounds} />
              </dl>
              <p className="dm-inline-note">{selectedEndpoint?.description ?? '选择已登记端点进行测速。'}{selectedEndpoint?.premium ? ' 此端点标记为高级数据源。' : ''}</p>
              {endpointResult ? (
                <div className="dm-endpoint-result" role="status" aria-label="最近一次端点测速结果">
                  <span className="dm-eyebrow">最近测速结果</span>
                  <dl className="dm-endpoint-meta">
                    {compactPairs(endpointResult, 8).map(([label, value]) => <Metric key={label} label={label} value={value} />)}
                  </dl>
                </div>
              ) : null}
            </>
          ) : (
            <div className="dm-empty" role={endpointLoadError ? 'alert' : 'status'}><strong>UNAVAILABLE · 端点登记表不可用</strong><span>{endpointLoadError || '服务未返回可测速的登记端点。'}</span></div>
          )}
        </Card>

        <Card id="extensions" title="扩展数据" eyebrow="REGISTERED" hidden={hiddenCards.has('extensions')} onHide={hideCard}>
          {extensions.length ? (
            <div className="dm-table-wrap" tabIndex={0} role="region" aria-label="扩展数据列表，可横向滚动">
              <table className="dm-table">
                <thead><tr><th scope="col">扩展</th><th scope="col">状态</th><th scope="col">最近更新</th><th scope="col">操作</th></tr></thead>
                <tbody>
                  {extensions.map((extension) => (
                    <tr key={extension.id}>
                      <th scope="row"><strong>{extension.label}</strong><span>{extension.description ?? '已登记的扩展数据源'}</span><code>{extension.id}</code></th>
                      <td><StatusBadge value={extension.pull?.last_status ?? 'registered'} /></td>
                      <td>{formatTimestamp(extension.updated_at ?? extension.latest_sync_date)}</td>
                      <td><button className="dm-button dm-button--quiet" type="button" disabled={activeAction === 'runExtension' || loadState === 'unavailable'} onClick={() => setExtensionToRun(extension)}>手动拉取</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="dm-empty"><strong>EMPTY · 无登记扩展</strong><span>服务没有返回可手动拉取的扩展数据。</span></div>
          )}
        </Card>

        <Card id="history" title="同步历史" eyebrow="AUDIT" hidden={hiddenCards.has('history')} onHide={hideCard}>
          {history.length ? (
            <div className="dm-table-wrap" tabIndex={0} role="region" aria-label="同步历史，可横向滚动">
              <table className="dm-table">
                <thead><tr><th scope="col">操作</th><th scope="col">状态</th><th scope="col">时间</th><th scope="col">说明</th></tr></thead>
                <tbody>
                  {history.map((item) => (
                    <tr key={item.id}>
                      <th scope="row"><button className="dm-table-row-button" type="button" onClick={() => void openJobDetails(item.id)}><strong>{item.stage ?? '数据同步'}</strong><code>{item.id}</code></button></th>
                      <td><StatusBadge value={item.status} /></td>
                      <td>{formatTimestamp(item.started_at ?? item.finished_at)}</td>
                      <td>{item.result ? displayValue(item.result) : item.progress === undefined ? '—' : `${item.progress}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="dm-empty"><strong>EMPTY · 无同步记录</strong><span>尚无可展示的同步任务历史。</span></div>
          )}
        </Card>


        <Card id="danger" title="清除数据" eyebrow="DANGER ZONE" hidden={hiddenCards.has('danger')} onHide={hideCard}>
          <div className="dm-danger-copy">
            <strong>清除本地市场数据</strong>
            <p>删除本机缓存和持久化市场数据。此操作不可撤销，不影响页面显示偏好。</p>
          </div>
          <button className="dm-button dm-button--danger" type="button" disabled={loadState === 'unavailable'} onClick={() => { setClearArmed(true); setAnnouncement('清除数据已进入第二次确认') }}>
            准备清除
          </button>
        </Card>
      </div>
      {pullTypesOpen ? (
        <PullTypesDialog
          index={pullIndex}
          etf={pullEtf}
          pending={activeAction === 'setPullTypes'}
          onCancel={() => setPullTypesOpen(false)}
          onSave={(index, etf) => {
            setPullIndex(index)
            setPullEtf(etf)
            void postAction({ type: 'setPullTypes', aShare: true, index, etf }, '数据范围偏好已保存').then((ok) => {
              if (ok) setPullTypesOpen(false)
            })
          }}
        />
      ) : null}
      {repairOpen ? (
        <RepairDialog
          latest={latest}
          pending={activeAction === 'repairDaily'}
          onCancel={() => setRepairOpen(false)}
          onSave={(startDate) => void postAction({ type: 'repairDaily', startDate }, `从 ${startDate} 开始的数据修正已提交`).then((ok) => { if (ok) setRepairOpen(false) })}
        />
      ) : null}
      {extensionOpen ? (
        <ExtensionManagementDialog
          extensions={extensions}
          pending={activeAction}
          onCancel={() => setExtensionOpen(false)}
          onExecute={executeExtensionAction}
        />
      ) : null}
      {endpointOpen && registeredEndpoints ? (
        <EndpointDialog
          registry={registeredEndpoints}
          selectedUrl={endpointUrl}
          pending={activeAction === 'testEndpoint' || activeAction === 'switchEndpoint'}
          onCancel={() => setEndpointOpen(false)}
          onTest={(url) => {
            setEndpointUrl(url)
            void postAction({ type: 'testEndpoint', url }, '端点测速完成', (payload) => setEndpointResult(payload))
          }}
          onSwitch={(url) => {
            setEndpointUrl(url)
            void postAction({ type: 'switchEndpoint', url }, '数据端点已切换')
          }}
        />
      ) : null}
      {jobDetail || jobDetailLoading ? <JobDetailsDialog job={jobDetail} loading={jobDetailLoading} onClose={() => { setJobDetail(null); setJobDetailLoading(false) }} /> : null}

      {stopConfirmOpen ? (
        <ConfirmDialog
          title="确认停止当前同步？"
          description={`将向上游提交“停止”信号，任务会尽快退出并保留已写入数据。`}
          confirmLabel="停止同步"
          confirmDanger
          pending={activeAction === 'cancelPipelineJob'}
          onCancel={() => {
            setStopConfirmOpen(false)
            setStopJobId('')
            setAnnouncement('已取消停止同步')
          }}
          onConfirm={() => {
            const targetJobId = stopJobId
            if (!targetJobId) {
              setStopConfirmOpen(false)
              setAnnouncement('未找到可停止的任务')
              return Promise.resolve()
            }
            return postAction({ type: 'cancelPipelineJob', id: targetJobId }, '数据同步停止已提交').then((succeeded) => {
              if (succeeded) {
                setStopConfirmOpen(false)
                setStopJobId('')
              }
            })
          }}
        >
          <p className="dm-dialog-note">这是协作式停止，不会清除已完成的数据；若需完整覆盖结果可在停止后重新触发“立即同步”。</p>
        </ConfirmDialog>
      ) : null}
      {extensionToRun ? (
        <ConfirmDialog
          title={`手动拉取 ${extensionToRun.label}`}
          description={`将立即运行扩展“${extensionToRun.id}”。此操作可能占用带宽并覆盖该扩展的现有快照；不会清除其他数据。`}
          confirmLabel="确认拉取"
          pending={activeAction === 'runExtension'}
          onCancel={() => setExtensionToRun(null)}
          onConfirm={async () => {
            const extension = extensionToRun
            const succeeded = await postAction({ type: 'runExtension', id: extension.id }, `${extension.label} 手动拉取已提交`)
            if (succeeded) setExtensionToRun(null)
          }}
        />
      ) : null}
      {clearArmed ? (
        <ConfirmDialog
          title="确认清除本地数据？"
          description="此操作将永久删除所有已同步的本地数据，包括："
          confirmLabel="清除数据"
          confirmDanger
          confirmDisabled={clearPhrase !== dataClearConfirmation}
          pending={activeAction === 'clearData'}
          onCancel={() => {
            setClearArmed(false)
            setClearPhrase('')
            setAnnouncement('已取消清除数据')
          }}
          onConfirm={() => {
            void postAction({ type: 'clearData', confirmation: clearPhrase }, '本地市场数据已清除').then((succeeded) => {
              if (succeeded) {
                setClearArmed(false)
                setClearPhrase('')
              }
            })
          }}
        >
          <ul className="dm-dialog-list">
            <li>个股维表、日 K、除权因子</li>
            <li>Enriched 指标数据、分钟 K</li>
            <li>财务数据、指数、ETF</li>
          </ul>
          <p className="dm-dialog-warning">操作不可恢复，需重新执行同步才能恢复数据。</p>
          <p className="dm-dialog-note">此操作不会清除扩展数据，如需删除请在扩展数据设置中单独操作。</p>
          <label className="dm-dialog-field">
            <span>输入确认短语 <code>{dataClearConfirmation}</code></span>
            <input
              data-autofocus
              value={clearPhrase}
              onChange={(event) => setClearPhrase(event.currentTarget.value)}
              autoComplete="off"
              spellCheck={false}
              aria-label="清除数据确认短语"
              aria-describedby="dm-clear-warning"
            />
          </label>
          <p id="dm-clear-warning" className="dm-dialog-hint">只有完整匹配确认短语后才能提交。</p>
        </ConfirmDialog>
      ) : null}
    </main>
  )
}
