'use client'

// 盘中异动面板（市场级视图）。
//
// PanelSpec 风险边界：
// - 数据来源是个人维护的 TSP 研究数据服务（`/api/abnormal/{intraday,overview}`），**不是官方行情源**，
//   也不是交易所公告：异动信号与「交易所偏离值口径」的接近度只作研究参考，不能当合规披露或撮合口径。
// - 覆盖整个 A 股市场，没有单一交易品种可判：适用性按工作区市场范围门控
//   （marketUniverseIncludesAShares），范围不含 A 股时显式「不适用」且根本不发请求。
// - 读取失败一律显式错误态：**不回落本地 fixture**，也不复用上一轮结果冒充当前异动。
// - 盘中按间隔周期重读；上游行序就是信号优先级（涨停 > 炸板 > 翘板 > 跌停 > 新高 > 新低 > 放量），
//   面板逐行透传不重排，也不按涨跌幅或接近度二次排序。
// - 四态（ok/empty/partial/error）在 UI 上可区分：空结果是「当前没有异动」，与数据源坏掉严格分开。

import { useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import type { MarketUniverse } from '@/lib/market-data'
import {
  fromTspSymbol,
  marketUniverseIncludesAShares,
  type TspAbnormalOverviewRecord,
  type TspScalarRow,
} from '@/lib/tsp-market-flow'
import type { TspResult } from '@/lib/tsp-envelope'
import { PanelShell } from '../panel-shell'
import {
  TspNotApplicableState,
  TspSourceLine,
  TspStateNotice,
  TspStatusBadge,
  tspStatusLabel,
} from './tsp-panel-state'
import styles from './abnormal-moves.module.css'
import type { FieldSpec, PanelSpec } from '@/lib/panel-spec'

type AbnormalView = 'intraday' | 'overview'

const ABNORMAL_VIEWS: readonly AbnormalView[] = ['intraday', 'overview']
const VIEW_LABELS: Record<AbnormalView, string> = { intraday: '盘中异动', overview: '异动边缘总览' }
const REFRESH_CHOICES: readonly string[] = ['15', '30', '60', '0']
const DEFAULT_VIEW: AbnormalView = 'intraday'
const DEFAULT_REFRESH = '30'

/** 渲染有界：上游单次最多 2000 条异动，超出部分显式告知而不是静默截断。 */
const MAX_ROWS = 120
/** 行内字段 schema 在 TSP 侧未核实，按标量行透传；列取各行字段并集，超出显式告知不静默丢列。 */
const MAX_COLUMNS = 12

/**
 * 异动信号 → 中文标签。键名取自上游 `signal` 字段与 `counts` 映射；
 * 上游新增或改名的信号一律回落显示原始键，不静默归类到已知信号里。
 */
const SIGNAL_LABELS: Record<string, string> = {
  limit_up: '涨停',
  broken: '炸板',
  broken_limit: '炸板',
  reopen_limit: '翘板',
  reseal_limit: '翘板',
  limit_down: '跌停',
  new_high: '新高',
  new_low: '新低',
  volume_surge: '放量',
  high_volume: '放量',
}

/** 总览计数分区的键名同样透传：未知键显示原始键。 */
const COUNT_LABELS: Record<string, string> = {
  triggered: '已触发',
  edge: '临界',
  watch: '观察',
}

/** 设置项校验回落：config 里的非法值一律回落到 schema 的默认值，不把脏值带进请求。 */
function readView(value: unknown): AbnormalView {
  return ABNORMAL_VIEWS.includes(value as AbnormalView) ? (value as AbnormalView) : DEFAULT_VIEW
}

function readRefreshSeconds(value: unknown): string {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  return REFRESH_CHOICES.includes(text) ? text : DEFAULT_REFRESH
}

function formatCell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
  return value
}

/** 列取各行字段并集，保持首次出现顺序；超出上限的字段计数后显式告知。 */
function unionColumns(rows: readonly TspScalarRow[]): { columns: string[]; hidden: number } {
  const columns: string[] = []
  let hidden = 0
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (columns.includes(key)) continue
      if (columns.length >= MAX_COLUMNS) hidden += 1
      else columns.push(key)
    }
  }
  return { columns, hidden }
}

const ABNORMAL_SETTINGS: FieldSpec[] = [
  {
    key: 'view',
    label: '异动视图',
    kind: 'select',
    default: 'intraday',
    options: [
      { value: 'intraday', label: '盘中异动聚合' },
      { value: 'overview', label: '异动边缘总览' },
    ],
  },
  {
    key: 'refreshSeconds',
    label: '刷新间隔',
    kind: 'select',
    default: '30',
    options: [
      { value: '15', label: '15 秒' },
      { value: '30', label: '30 秒' },
      { value: '60', label: '60 秒' },
      { value: '0', label: '手动' },
    ],
  },
]

export function AbnormalMovesPanel({
  universe,
  onSelect,
  onClose,
  config,
  onConfigChange,
}: {
  /** 当前工作区市场范围；市场级门控的输入。缺席（旧存档）按含 A 股处理。 */
  universe?: MarketUniverse
  onSelect?: (symbol: string) => void
  onClose?: () => void
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const client = useMemo(() => createDataManagementHttpClient({ fetcher: globalThis.fetch.bind(globalThis) }), [])
  const [intraday, setIntraday] = useState<TspResult<TspScalarRow> | null>(null)
  const [overview, setOverview] = useState<TspResult<TspAbnormalOverviewRecord> | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [readKey, setReadKey] = useState(0)
  // onConfigChange 存在 → 面板受控，渲染值只来自 config；缺席 → 本地 state 兜底（工具栏照常可用）。
  const [localConfig, setLocalConfig] = useState<Record<string, unknown>>(() => ({ ...config }))
  const activeConfig = onConfigChange ? config ?? {} : localConfig
  const view = readView(activeConfig.view)
  const refreshSeconds = readRefreshSeconds(activeConfig.refreshSeconds)
  // 市场级门控：整个市场的异动没有单一交易品种可判，改判工作区市场范围。
  const applicable = marketUniverseIncludesAShares(universe)

  function updateConfig(patch: Record<string, unknown>) {
    if (onConfigChange) onConfigChange({ ...config, ...patch })
    else setLocalConfig((current) => ({ ...current, ...patch }))
  }

  useEffect(() => {
    if (!applicable) return
    let cancelled = false

    async function read() {
      setRefreshing(true)
      if (view === 'intraday') {
        const envelope = await client.getAbnormalIntraday()
        // 卸载/视图切换后不再 setState，避免过期响应覆盖新视图的数据。
        if (cancelled) return
        setIntraday(envelope)
      } else {
        const envelope = await client.getAbnormalOverview()
        if (cancelled) return
        setOverview(envelope)
      }
      setRefreshing(false)
    }

    void read()
    const intervalMs = Number(refreshSeconds) * 1000
    // 「手动」（0 秒）不建定时器；间隔变化会重建定时器，卸载时清理。
    if (!(intervalMs > 0)) {
      return () => {
        cancelled = true
      }
    }
    const timer = setInterval(() => {
      void read()
    }, intervalMs)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [applicable, client, view, refreshSeconds, readKey])

  const result: TspResult<TspScalarRow> | TspResult<TspAbnormalOverviewRecord> | null =
    view === 'intraday' ? intraday : overview
  const loading = applicable && result === null

  // 行序 = 信号优先级：逐行透传，只做渲染上限截断。
  const intradayRows = useMemo(() => (intraday === null ? [] : intraday.records.slice(0, MAX_ROWS)), [intraday])
  const hiddenRows = intraday === null ? 0 : intraday.records.length - intradayRows.length
  const intradayColumns = useMemo(() => unionColumns(intradayRows), [intradayRows])

  /** 信号分布同样按首次出现顺序累计，因此分布条读起来就是上游的信号优先级。 */
  const signalDistribution = useMemo(() => {
    const order: Array<{ key: string; count: number }> = []
    for (const row of intraday?.records ?? []) {
      const signal = typeof row.signal === 'string' ? row.signal : '未标注'
      const seen = order.find((item) => item.key === signal)
      if (seen === undefined) order.push({ key: signal, count: 1 })
      else seen.count += 1
    }
    return order
  }, [intraday])

  // 总览的三种判别式分区展示：压成一张表会把 counts 与 thresholds 静默丢掉。
  const overviewSections = useMemo(() => {
    const counts: Array<[string, number]> = []
    const rules: Array<Extract<TspAbnormalOverviewRecord, { section: 'rule' }>> = []
    const edges: TspScalarRow[] = []
    for (const record of overview?.records ?? []) {
      if (record.section === 'counts') counts.push(...Object.entries(record.counts))
      else if (record.section === 'rule') rules.push(record)
      else edges.push(record.row)
    }
    return { counts, rules, edges: edges.slice(0, MAX_ROWS), hiddenEdges: Math.max(0, edges.length - MAX_ROWS) }
  }, [overview])

  const edgeColumns = useMemo(() => unionColumns(overviewSections.edges), [overviewSections])

  const label = applicable ? tspStatusLabel(result, loading || refreshing) : '不适用'
  const badge = <TspStatusBadge status={applicable ? result?.status ?? 'error' : 'error'} label={label} />
  const showData = result !== null && (result.status === 'ok' || result.status === 'partial')

  function retry() {
    if (view === 'intraday') setIntraday(null)
    else setOverview(null)
    setReadKey((key) => key + 1)
  }

  // 工作区市场范围不含 A 股：只渲染显式「不适用」，不展示工具栏、来源行或任何异动数据。
  if (!applicable) {
    return (
      <PanelShell
        icon="bolt"
        title="盘中异动"
        hint="TSP · A 股研究"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={badge}
      >
        <p className={styles.note} role="status">
          市场级视图按工作区市场范围判定适用性，不按单个交易品种。
        </p>
        <TspNotApplicableState symbol={`当前工作区市场范围 ${universe ?? '未设置'}`} scope="A 股市场异动数据" />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="bolt"
      title={VIEW_LABELS[view]}
      hint="TSP · A 股研究"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={badge}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <div className={styles.views} role="group" aria-label="异动视图">
          {ABNORMAL_VIEWS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              className={`chip-btn md-typescale-label-medium ${view === key ? 'chip-active' : ''}`}
              onClick={() => updateConfig({ view: key })}
            >
              {VIEW_LABELS[key]}
            </button>
          ))}
        </div>
        <label className={styles.field}>
          <span>刷新</span>
          <select
            value={refreshSeconds}
            onChange={(event) => updateConfig({ refreshSeconds: readRefreshSeconds(event.target.value) })}
            aria-label="刷新间隔"
          >
            <option value="15">15 秒</option>
            <option value="30">30 秒</option>
            <option value="60">60 秒</option>
            <option value="0">手动</option>
          </select>
        </label>
        <button type="button" className={styles.refreshButton} onClick={() => setReadKey((key) => key + 1)}>
          刷新
        </button>
      </div>

      {result !== null && <TspSourceLine view={result} />}

      <TspStateNotice
        view={result}
        loading={loading}
        label={`${VIEW_LABELS[view]}数据`}
        emptyHint={view === 'intraday' ? '当前没有触发异动的标的' : '当前没有临界或已触发的异动'}
        onRetry={retry}
      />

      {showData && view === 'intraday' && (
        <>
          <div className={styles.distribution} role="status">
            {signalDistribution.length === 0
              ? '上游未标注信号字段'
              : signalDistribution.map((item) => `${SIGNAL_LABELS[item.key] ?? item.key} ${item.count}`).join(' · ')}
          </div>
          <div className={styles.scroll}>
            <table className="data-table">
              <thead>
                <tr className="md-typescale-label-small">
                  {intradayColumns.columns.map((column) => (
                    <th key={column} scope="col" className="num">
                      {column === 'signal' ? '信号' : column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {intradayRows.map((row, index) => {
                  const target = fromTspSymbol(row.symbol)
                  return (
                    <tr
                      key={`${String(row.symbol ?? index)}-${index}`}
                      tabIndex={target === null ? undefined : 0}
                      title={target === null ? undefined : `切换主组至 ${target}`}
                      onClick={() => {
                        if (target !== null) onSelect?.(target)
                      }}
                      onKeyDown={(event) => {
                        if (target !== null && (event.key === 'Enter' || event.key === ' ')) onSelect?.(target)
                      }}
                    >
                      {intradayColumns.columns.map((column) => (
                        <td key={column} className="num md-typescale-body-small">
                          {column === 'signal' && typeof row.signal === 'string'
                            ? SIGNAL_LABELS[row.signal] ?? row.signal
                            : formatCell(row[column])}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {hiddenRows > 0 && (
              <p className={styles.note} role="status">
                还有 {hiddenRows} 条异动未显示。
              </p>
            )}
            {intradayColumns.hidden > 0 && (
              <p className={styles.note} role="status">
                上游还返回了 {intradayColumns.hidden} 个字段未显示。
              </p>
            )}
          </div>
        </>
      )}

      {showData && view === 'overview' && (
        <div className={styles.scroll}>
          <section className={styles.section}>
            <h3>触发计数</h3>
            {overviewSections.counts.length === 0 ? (
              <p className={styles.note}>上游未返回计数分区</p>
            ) : (
              <div className={styles.counts}>
                {overviewSections.counts.map(([key, value]) => (
                  <span key={key}>
                    {COUNT_LABELS[key] ?? key} <strong>{value}</strong>
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className={styles.section}>
            <h3>交易所偏离值口径</h3>
            {overviewSections.rules.length === 0 ? (
              <p className={styles.note}>上游未返回口径分区</p>
            ) : (
              overviewSections.rules.map((rule) => (
                <div key={`${rule.board}-${String(rule.st)}`} className={styles.rule}>
                  <div className={styles.ruleHeader}>
                    <span>{rule.board}</span>
                    <span className="signal-badge">{rule.st ? 'ST' : '非 ST'}</span>
                  </div>
                  {Object.entries(rule.thresholds).length === 0 ? (
                    <p className={styles.note}>该板块未返回偏离值阈值</p>
                  ) : (
                    <div className={styles.thresholds}>
                      {Object.entries(rule.thresholds).map(([window, bounds]) => (
                        <span key={window}>
                          {window}:{' '}
                          {Object.entries(bounds)
                            .map(([side, value]) => `${side} ${value}`)
                            .join(' / ')}
                        </span>
                      ))}
                    </div>
                  )}
                  {rule.note !== undefined && <p className={styles.note}>{rule.note}</p>}
                </div>
              ))
            )}
          </section>

          <section className={styles.section}>
            <h3>接近度</h3>
            {overviewSections.edges.length === 0 ? (
              <p className={styles.note}>上游未返回接近度分区</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr className="md-typescale-label-small">
                    {edgeColumns.columns.map((column) => (
                      <th key={column} scope="col" className="num">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {overviewSections.edges.map((row, index) => {
                    const target = fromTspSymbol(row.symbol)
                    return (
                      <tr
                        key={`${String(row.symbol ?? index)}-${index}`}
                        tabIndex={target === null ? undefined : 0}
                        title={target === null ? undefined : `切换主组至 ${target}`}
                        onClick={() => {
                          if (target !== null) onSelect?.(target)
                        }}
                        onKeyDown={(event) => {
                          if (target !== null && (event.key === 'Enter' || event.key === ' ')) onSelect?.(target)
                        }}
                      >
                        {edgeColumns.columns.map((column) => (
                          <td key={column} className="num md-typescale-body-small">
                            {formatCell(row[column])}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {overviewSections.hiddenEdges > 0 && (
              <p className={styles.note} role="status">
                还有 {overviewSections.hiddenEdges} 条接近度记录未显示。
              </p>
            )}
          </section>
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ABNORMAL_MOVES_SPEC: PanelSpec<'abnormal'> = {
  type: 'abnormal',
  component: AbnormalMovesPanel,
  meta: {
    label: '盘中异动',
    icon: 'bolt',
    w: 6,
    h: 11,
    minW: 4,
    minH: 7,
    lane: { tier: 'WARM', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['ABN', 'ABNORMAL'],
  // 市场级视图：门控吃工作区市场范围，不随联动组品种变化。
  quoteBound: false,
  multiInstance: false,
  settings: ABNORMAL_SETTINGS,
}
