'use client'

// 情绪周期面板（市场级视图）：五档环境分、6 阶段情绪周期分段、概念/行业主线排名。
//
// PanelSpec 风险边界：
// - 数据来源是个人维护的 TSP 研究数据服务（`/api/regime/{latest,history,states,phases,mainline}`），
//   **不是官方行情源**：环境分、阶段划分与主线排名都是上游自建口径的研究结论，不能当合规披露使用。
// - 主线排名的成分可信度由上游自述（`membership_note`）：概念成分是当前快照回看历史，早年有归属漂移。
//   该自述随信封 warning 到达，**必须显示在 provenance 区**，面板不吞掉、不改写、不降级为省略号。
// - 覆盖整个 A 股市场，没有单一交易品种可判：适用性按工作区市场范围门控
//   （marketUniverseIncludesAShares），范围不含 A 股时显式「不适用」且根本不发请求。
// - 三块读各自独立四态：某一块坏掉不影响其余块，`empty`（当期没有分段/排名）与 `error`（数据源坏了）
//   在使用者眼里严格可区分，读取失败**不回落本地 fixture**、不复用上一窗口结果冒充当期。

import { useEffect, useMemo, useState } from 'react'
import { createDataManagementHttpClient } from '@/lib/data-management-client'
import type { MarketUniverse } from '@/lib/market-data'
import {
  fromTspSymbol,
  marketUniverseIncludesAShares,
  TSP_SECTOR_KINDS,
  type TspMainlineRecord,
  type TspRegimePhaseSegment,
  type TspScalarRow,
  type TspSectorKind,
} from '@/lib/tsp-market-flow'
import type { TspResult } from '@/lib/tsp-envelope'
import { PanelShell } from '../panel-shell'
import {
  TspNotApplicableState,
  TspSourceLine,
  TspStateNotice,
  TspStatusBadge,
  tspStatusLabel,
  type TspView,
} from './tsp-panel-state'
import styles from './market-regime.module.css'
import type { FieldSpec, PanelSpec } from '@/lib/panel-spec'

const STATE_DAY_CHOICES: readonly string[] = ['30', '60', '120']
const DEFAULT_STATE_DAYS = '60'
const DEFAULT_KIND: TspSectorKind = 'concept'
const KIND_LABELS: Record<TspSectorKind, string> = { concept: '概念', industry: '行业' }

/** 渲染有界：主线排名上游最多 3000 条，逐块截断并显式告知。 */
const MAX_MAINLINE_ROWS = 40
const MAX_COLUMNS = 10
/** 趋势条只画最近这些天，避免几百个 1px 条挤成一团。 */
const MAX_TREND_POINTS = 60

/**
 * 五档环境状态 → 中文标签。上游多数返回自带 `label`，此处只作为 label 缺席时的回落；
 * 未知状态键一律显示原始键，不静默归到已知档位。
 */
const STATE_LABELS: Record<string, string> = {
  strong: '强势',
  moderate_strong: '偏强',
  mid_strong: '偏强',
  range: '震荡',
  neutral: '震荡',
  moderate_weak: '偏弱',
  mid_weak: '偏弱',
  weak: '弱势',
}

/** 6 阶段情绪周期 → 中文标签。同样只在上游未给 `label` 时回落，未知阶段显示原始键。 */
const PHASE_LABELS: Record<string, string> = {
  ice: '冰点',
  start: '启动',
  launch: '启动',
  main: '主升',
  main_rise: '主升',
  climax: '高潮',
  ebb: '退潮',
  recede: '退潮',
  repair: '修复',
}

function formatCell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '—'
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'number') return value.toLocaleString('zh-CN', { maximumFractionDigits: 4 })
  return value
}

/** 列取各行字段并集，保持首次出现顺序；超出上限的字段计数后显式告知，不静默丢列。 */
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

/** 设置项校验回落：config 里的非法值一律回落到 schema 的默认值，不把脏值带进请求。 */
function readKind(value: unknown): TspSectorKind {
  return TSP_SECTOR_KINDS.includes(value as TspSectorKind) ? (value as TspSectorKind) : DEFAULT_KIND
}

function readStateDays(value: unknown): string {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  return STATE_DAY_CHOICES.includes(text) ? text : DEFAULT_STATE_DAYS
}

const MARKET_REGIME_SETTINGS: FieldSpec[] = [
  {
    key: 'mainlineKind',
    label: '主线维度',
    kind: 'select',
    default: 'concept',
    options: [
      { value: 'concept', label: '概念主线' },
      { value: 'industry', label: '行业主线' },
    ],
  },
  {
    key: 'stateDays',
    label: '状态分布天数',
    kind: 'select',
    default: '60',
    options: [
      { value: '30', label: '30 日' },
      { value: '60', label: '60 日' },
      { value: '120', label: '120 日' },
    ],
  },
  {
    key: 'showTrend',
    label: '显示环境分趋势',
    kind: 'boolean',
    default: false,
  },
]

export function MarketRegimePanel({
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
  const [latest, setLatest] = useState<TspResult<TspScalarRow> | null>(null)
  const [states, setStates] = useState<TspResult<TspScalarRow> | null>(null)
  const [history, setHistory] = useState<TspResult<TspScalarRow> | null>(null)
  const [phases, setPhases] = useState<TspResult<TspRegimePhaseSegment> | null>(null)
  const [mainline, setMainline] = useState<TspResult<TspMainlineRecord> | null>(null)
  const [readKey, setReadKey] = useState(0)
  // onConfigChange 存在 → 面板受控，渲染值只来自 config；缺席 → 本地 state 兜底（工具栏照常可用）。
  const [localConfig, setLocalConfig] = useState<Record<string, unknown>>(() => ({ ...config }))
  const activeConfig = onConfigChange ? config ?? {} : localConfig
  const kind = readKind(activeConfig.mainlineKind)
  const stateDays = readStateDays(activeConfig.stateDays)
  const showTrend = activeConfig.showTrend === true
  // 市场级门控：整个市场的情绪周期没有单一交易品种可判，改判工作区市场范围。
  const applicable = marketUniverseIncludesAShares(universe)

  function updateConfig(patch: Record<string, unknown>) {
    if (onConfigChange) onConfigChange({ ...config, ...patch })
    else setLocalConfig((current) => ({ ...current, ...patch }))
  }

  useEffect(() => {
    if (!applicable) return
    let cancelled = false

    void (async () => {
      const [latestResult, statesResult, phasesResult, mainlineResult] = await Promise.all([
        client.getRegimeLatest(),
        client.getRegimeStates({ days: Number(stateDays) }),
        client.getRegimePhases(),
        client.getRegimeMainline({ kind }),
      ])
      // 卸载/参数变更后不再 setState，避免过期响应覆盖新参数的数据。
      if (cancelled) return
      setLatest(latestResult)
      setStates(statesResult)
      setPhases(phasesResult)
      setMainline(mainlineResult)
    })()

    return () => {
      cancelled = true
    }
  }, [applicable, client, kind, stateDays, readKey])

  // 趋势是可选块：关闭时根本不读历史（关闭动作本身在事件处理里清掉上一份历史）。
  useEffect(() => {
    if (!applicable || !showTrend) return
    let cancelled = false
    void (async () => {
      const result = await client.getRegimeHistory({ limit: MAX_TREND_POINTS })
      if (!cancelled) setHistory(result)
    })()
    return () => {
      cancelled = true
    }
  }, [applicable, client, showTrend, readKey])

  const environmentView = latest ?? states
  const environmentLoading = applicable && latest === null && states === null
  const latestRow = latest?.records[0]

  const latestFields = useMemo(() => {
    if (latestRow === undefined) return []
    return Object.entries(latestRow).slice(0, MAX_COLUMNS)
  }, [latestRow])

  const trend = useMemo(() => {
    const points: Array<{ date: string; score: number }> = []
    for (const row of history?.records ?? []) {
      const score = typeof row.score === 'number' ? row.score : null
      const date = typeof row.date === 'string' ? row.date : null
      if (score === null || date === null) continue
      points.push({ date, score })
    }
    const scores = points.map((point) => point.score)
    return {
      points: points.slice(-MAX_TREND_POINTS),
      min: scores.length === 0 ? null : Math.min(...scores),
      max: scores.length === 0 ? null : Math.max(...scores),
    }
  }, [history])

  const mainlineSections = useMemo(() => {
    const daily: TspScalarRow[] = []
    const leaders: TspScalarRow[] = []
    for (const record of mainline?.records ?? []) {
      if (record.section === 'daily') daily.push(record.row)
      else leaders.push(record.leader)
    }
    return {
      daily: daily.slice(0, MAX_MAINLINE_ROWS),
      hiddenDaily: Math.max(0, daily.length - MAX_MAINLINE_ROWS),
      leaders: leaders.slice(0, MAX_MAINLINE_ROWS),
    }
  }, [mainline])

  const dailyColumns = useMemo(() => unionColumns(mainlineSections.daily), [mainlineSections])
  const leaderColumns = useMemo(() => unionColumns(mainlineSections.leaders), [mainlineSections])

  // 头部徽标取三块里最坏的状态：任一块坏掉都不能被「已更新」盖过去。
  const worst = useMemo(() => {
    const views = [environmentView, phases, mainline]
    if (views.some((view) => view?.status === 'error')) return 'error' as const
    if (views.some((view) => view?.status === 'partial')) return 'partial' as const
    if (views.every((view) => view?.status === 'empty')) return 'empty' as const
    return views.some((view) => view !== null) ? ('ok' as const) : null
  }, [environmentView, phases, mainline])

  const loading = applicable && latest === null && phases === null && mainline === null
  // tspStatusLabel 只看外壳状态；徽标不代表任何单块的来源与时间，来源行由各块自己渲染。
  const worstView: TspView | null = worst === null ? null : { status: worst, fetchedAt: null, source: '', dropped: 0 }
  const label = applicable ? tspStatusLabel(worstView, loading) : '不适用'
  const badge = <TspStatusBadge status={applicable ? worst ?? 'error' : 'error'} label={label} />

  function retryAll() {
    setLatest(null)
    setStates(null)
    setPhases(null)
    setMainline(null)
    setReadKey((key) => key + 1)
  }

  // 工作区市场范围不含 A 股：只渲染显式「不适用」，不展示工具栏、来源行或任何环境数据。
  if (!applicable) {
    return (
      <PanelShell
        icon="cyclone"
        title="情绪周期"
        hint="TSP · A 股研究"
        onClose={onClose}
        bodyClassName={styles.body}
        headerExtra={badge}
      >
        <p className={styles.note} role="status">
          市场级视图按工作区市场范围判定适用性，不按单个交易品种。
        </p>
        <TspNotApplicableState symbol={`当前工作区市场范围 ${universe ?? '未设置'}`} scope="A 股市场环境数据" />
      </PanelShell>
    )
  }

  return (
    <PanelShell
      icon="cyclone"
      title="情绪周期"
      hint={`TSP · ${KIND_LABELS[kind]}主线`}
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={badge}
    >
      <div className={`${styles.toolbar} no-drag`}>
        <label className={styles.field}>
          <span>主线维度</span>
          <select
            value={kind}
            onChange={(event) => updateConfig({ mainlineKind: readKind(event.target.value) })}
            aria-label="主线维度"
          >
            <option value="concept">概念主线</option>
            <option value="industry">行业主线</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>状态分布</span>
          <select
            value={stateDays}
            onChange={(event) => updateConfig({ stateDays: readStateDays(event.target.value) })}
            aria-label="状态分布天数"
          >
            <option value="30">30 日</option>
            <option value="60">60 日</option>
            <option value="120">120 日</option>
          </select>
        </label>
        <label className={styles.field}>
          <input
            type="checkbox"
            checked={showTrend}
            onChange={(event) => {
              // 切换趋势开关时丢掉上一份历史：重开后先显式「读取中」，不拿旧窗口的历史冒充新读。
              setHistory(null)
              updateConfig({ showTrend: event.target.checked })
            }}
            aria-label="显示环境分趋势"
          />
          <span>趋势</span>
        </label>
        <button type="button" className={styles.refreshButton} onClick={retryAll}>
          刷新
        </button>
      </div>

      <div className={styles.scroll}>
        <section className={styles.section}>
          <h3>五档环境分</h3>
          {environmentView !== null && <TspSourceLine view={environmentView} />}
          <TspStateNotice
            view={environmentView}
            loading={environmentLoading}
            label="市场环境"
            emptyHint="上游当期未给出市场环境评分"
            onRetry={retryAll}
          />
          {latestRow !== undefined && (
            <div className={styles.metrics}>
              {latestFields.map(([key, value]) => (
                <span key={key}>
                  {key === 'state' && typeof value === 'string' ? '档位' : key}{' '}
                  <strong>
                    {key === 'state' && typeof value === 'string'
                      ? STATE_LABELS[value] ?? value
                      : formatCell(value)}
                  </strong>
                </span>
              ))}
            </div>
          )}
          {states !== null && states.records.length > 0 && (
            <div className={styles.distribution}>
              {states.records.map((row, index) => {
                const stateKey = typeof row.state === 'string' ? row.state : `档位${index + 1}`
                const stateLabel =
                  typeof row.label === 'string' ? row.label : STATE_LABELS[stateKey] ?? stateKey
                const pct = typeof row.pct === 'number' ? row.pct : null
                return (
                  <div key={`${stateKey}-${index}`} className={styles.distributionRow}>
                    <span className={styles.distributionLabel}>{stateLabel}</span>
                    <span className={styles.distributionBar} aria-hidden="true">
                      <span style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
                    </span>
                    <span className={styles.distributionValue}>
                      {formatCell(row.count)} 日{pct === null ? '' : ` · ${pct.toFixed(1)}%`}
                    </span>
                  </div>
                )
              })}
              <p className={styles.note}>状态分布窗口 {stateDays} 日</p>
            </div>
          )}
          {showTrend && (
            <div className={styles.trendBlock}>
              <TspStateNotice
                view={history}
                loading={history === null}
                label="市场环境历史"
                emptyHint="上游未提供环境分历史"
                onRetry={retryAll}
              />
              {trend.points.length > 0 && (
                <>
                  <div className={styles.trend}>
                    {trend.points.map((point) => (
                      <span
                        key={point.date}
                        className={styles.trendBar}
                        style={{ height: `${Math.max(2, Math.min(100, point.score))}%` }}
                        title={`${point.date} 环境分 ${point.score}`}
                      />
                    ))}
                  </div>
                  <p className={styles.note}>
                    近 {trend.points.length} 日环境分 {trend.points[0].score} →{' '}
                    {trend.points[trend.points.length - 1].score}（最低 {trend.min} 最高 {trend.max}）
                  </p>
                </>
              )}
            </div>
          )}
        </section>

        <section className={styles.section}>
          <h3>情绪周期分段</h3>
          {phases !== null && <TspSourceLine view={phases} />}
          <TspStateNotice
            view={phases}
            loading={applicable && phases === null}
            label="情绪周期阶段"
            emptyHint="上游当期未划分出情绪周期阶段"
            onRetry={retryAll}
          />
          {phases !== null && phases.records.length > 0 && (
            <div className={styles.phases}>
              {phases.records.map((segment) => (
                <div key={`${segment.phase}-${segment.start}`} className={styles.phase}>
                  <div className={styles.phaseHeader}>
                    <strong>{segment.label ?? PHASE_LABELS[segment.phase] ?? segment.phase}</strong>
                    <span className={styles.phaseRange}>
                      {segment.start} ~ {segment.end} · {segment.days} 日
                    </span>
                  </div>
                  <div className={styles.phaseMetrics}>
                    {segment.avgHeight !== undefined && <span>平均高度 {segment.avgHeight}</span>}
                    {segment.avgFirstBoard !== undefined && <span>首板 {segment.avgFirstBoard}</span>}
                    {segment.avgGe2 !== undefined && <span>连板 {segment.avgGe2}</span>}
                    {segment.avgPromo !== undefined && <span>晋级率 {segment.avgPromo}</span>}
                    {segment.avgSealRate !== undefined && <span>封板率 {segment.avgSealRate}</span>}
                  </div>
                  {/* 段内主导主线是本视图的核心：只显示阶段名等于把「什么阶段走什么主升」这个答案丢掉。 */}
                  {segment.topMainlines.length === 0 ? (
                    <p className={styles.note}>该段上游未给出主导主线</p>
                  ) : (
                    <ul className={styles.mainlineList}>
                      {segment.topMainlines.map((highlight) => (
                        <li key={highlight.member}>
                          <span className={styles.mainlineMember}>{highlight.member}</span>
                          {highlight.top5Days !== undefined && <span>前五 {highlight.top5Days} 日</span>}
                          {highlight.scoreSum !== undefined && <span>累计分 {highlight.scoreSum}</span>}
                          {highlight.maxBoards !== undefined && <span>最高 {highlight.maxBoards} 板</span>}
                          {highlight.leaderSymbol !== undefined && (
                            <span className="cell-symbol">{highlight.leaderSymbol}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.section}>
          <h3>{KIND_LABELS[kind]}主线排名</h3>
          {mainline !== null && <TspSourceLine view={mainline} />}
          {/* 上游对成分可信度的自述随信封 warning 到达；ok 态也要显示，绝不吞掉。 */}
          {mainline?.warning !== undefined && (
            <p className={styles.provenanceNote} role="status">
              上游成分说明：{mainline.warning}
            </p>
          )}
          <TspStateNotice
            view={mainline}
            loading={applicable && mainline === null}
            label={`${KIND_LABELS[kind]}主线排名`}
            emptyHint={`上游当期未给出${KIND_LABELS[kind]}主线排名`}
            onRetry={retryAll}
          />
          {mainlineSections.daily.length > 0 && (
            <>
              <h4 className={styles.subHeading}>每日排行</h4>
              <table className="data-table">
                <thead>
                  <tr className="md-typescale-label-small">
                    {dailyColumns.columns.map((column) => (
                      <th key={column} scope="col" className="num">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {mainlineSections.daily.map((row, index) => {
                    const target = fromTspSymbol(row.leader_symbol)
                    return (
                      <tr
                        key={`${String(row.member ?? index)}-${String(row.date ?? index)}-${index}`}
                        tabIndex={target === null ? undefined : 0}
                        title={target === null ? undefined : `切换主组至 ${target}`}
                        onClick={() => {
                          if (target !== null) onSelect?.(target)
                        }}
                        onKeyDown={(event) => {
                          if (target !== null && (event.key === 'Enter' || event.key === ' ')) onSelect?.(target)
                        }}
                      >
                        {dailyColumns.columns.map((column) => (
                          <td key={column} className="num md-typescale-body-small">
                            {formatCell(row[column])}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {mainlineSections.hiddenDaily > 0 && (
                <p className={styles.note} role="status">
                  还有 {mainlineSections.hiddenDaily} 条排行未显示。
                </p>
              )}
              {dailyColumns.hidden > 0 && (
                <p className={styles.note} role="status">
                  上游还返回了 {dailyColumns.hidden} 个字段未显示。
                </p>
              )}
            </>
          )}
          {mainlineSections.leaders.length > 0 && (
            <>
              <h4 className={styles.subHeading}>窗口领跑</h4>
              <table className="data-table">
                <thead>
                  <tr className="md-typescale-label-small">
                    {leaderColumns.columns.map((column) => (
                      <th key={column} scope="col" className="num">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {mainlineSections.leaders.map((row, index) => {
                    const target = fromTspSymbol(row.leader_symbol)
                    return (
                      <tr
                        key={`${String(row.member ?? index)}-${index}`}
                        tabIndex={target === null ? undefined : 0}
                        title={target === null ? undefined : `切换主组至 ${target}`}
                        onClick={() => {
                          if (target !== null) onSelect?.(target)
                        }}
                        onKeyDown={(event) => {
                          if (target !== null && (event.key === 'Enter' || event.key === ' ')) onSelect?.(target)
                        }}
                      >
                        {leaderColumns.columns.map((column) => (
                          <td key={column} className="num md-typescale-body-small">
                            {formatCell(row[column])}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </>
          )}
        </section>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const MARKET_REGIME_SPEC: PanelSpec<'regime'> = {
  type: 'regime',
  component: MarketRegimePanel,
  meta: {
    label: '情绪周期',
    icon: 'cyclone',
    w: 6,
    h: 13,
    minW: 4,
    minH: 9,
    lane: { tier: 'WARM', transport: 'query', mode: 'PARTIAL' },
  },
  commands: ['REGIME', 'CYCLE'],
  // 市场级视图：门控吃工作区市场范围，不随联动组品种变化。
  quoteBound: false,
  multiInstance: false,
  settings: MARKET_REGIME_SETTINGS,
}
