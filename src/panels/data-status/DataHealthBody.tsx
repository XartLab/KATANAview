// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import '../../styles/data-health.css'
import '../../styles/data-status.css'
import { CN_PENDING } from '../../analysis/cn-pending'
import {
  dataHealthClient,
  type HealthGroup,
  type HealthIssue,
  type HealthIssueKind,
} from '../../connections/sources/data-health'
import { dataStatusClient } from '../../connections/sources/data-status'
import { formatTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { BatchProgress } from '../../ui/BatchProgress'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import { StatStrip, type StatItem, type StatTone } from '../../ui/StatStrip'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import {
  KIND_ORDER,
  KIND_TONE,
  PAGE_ROWS,
  canRefetch,
  keepSelected,
  outcomeOf,
  tallyOf,
  type BatchItem,
  type BatchState,
} from './data-health-model'
import { CoverageSection } from './CoverageSection'
import { HealthIssueRow } from './HealthIssueRow'
import { showDayOnChart } from './show-on-chart'
import { useCoverageHealth } from './use-coverage-health'
import { useDataHealth } from './use-data-health'
import { useHealthText } from './use-health-text'
import { useInstrumentInfo } from './use-instrument-info'

// 「数据 › 体检」（#2787，TSP X14 画像卡片、X15 数据健康检查、X16 数据修补里的「批量重取」）：本机服务对本地仓库里 A 股的日 K 与分钟 K
// 跑判据（packages/market 的 data-health.ts，口径照 TSP），这里画画像、按类分组的问题清单、勾选后逐条重取。
// 界面思路参考 TSP 的 RepairDailyPanel / MinuteGapPanel / StatCard（MIT，ef7a9c9，2026-12-08 读），按我们的件重写：
// 比它多的——每条能点开看仓库里的原始行与判据原文、能「在图上看」那一天；停牌和缺口分开计、停牌灰着单列；批量重取逐条出结果。
// 只读体检，重取只是按原来源再取一遍（决策记录 0046），不手改值。

const ASHARE = /\.(XSHG|XSHE|BJSE)$/
const ALL = '*'

const TONE_OF: Readonly<Record<HealthIssueKind, StatTone>> = {
  'bad-row': 'danger',
  snapshot: 'warn',
  'minute-gap': 'info',
  halted: 'muted',
}

// 组件缺什么由清单决定，本机服务没连上或仓库为空时也能查。
function HealthScroll({ children }: { children: ReactNode }) {
  const { t, i18n } = useLingui()
  const title = t`未接入的组件`
  return (
    <div className="kc-health-scroll">
      {children}
      {CN_PENDING.length > 0 && (
        <section className="kc-health-group" data-tone="neutral" aria-label={title}>
          <header className="kc-health-group-head">
            <h4>{title}</h4>
          </header>
          <ul className="kc-health-list">
            {CN_PENDING.map(({ id, name, need }) => (
              <li key={id} className="kc-health-issue kc-health-line">
                <span className="kc-health-name" title={i18n._(name)}>
                  {i18n._(name)}
                </span>
                <span className="kc-data-muted">{i18n._(need)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

export function DataHealthBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const text = useHealthText()
  useDisplayZone()
  const [instrument, setInstrument] = useState<string | null>(null)
  const data = useDataHealth(instrument)
  // 覆盖与停更（#2859）跟日 K 体检同一个节拍：换品种、重新体检、批量重取完各跑一次
  const [round, setRound] = useState(0)
  const coverage = useCoverageHealth(instrument, round)
  // 每日存档不依赖 K 线：仓库里还没有 K 线、存档里已经有表时，覆盖与停更照样画（#3027 评审）
  const archived =
    coverage.coverage?.warehouse !== undefined &&
    coverage.coverage.warehouse !== 'none' &&
    (coverage.coverage.tables?.items.length ?? 0) > 0
  const rerun = () => {
    data.rerun()
    setRound((value) => value + 1)
  }
  const [instruments, setInstruments] = useState<readonly string[]>([])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [shown, setShown] = useState<Readonly<Partial<Record<HealthIssueKind, number>>>>({})
  const [batch, setBatch] = useState<readonly BatchItem[] | null>(null)
  const [batchRunning, setBatchRunning] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const stop = useRef(false)
  const idBase = useId()
  const info = useInstrumentInfo()

  // 品种下拉：仓库里有的 A 股序列（读「数据集」页那一份）；重新体检时也重读（体检开着时仓库里多了序列，#2859）
  useEffect(() => {
    let stopped = false
    void dataStatusClient.get().then((status) => {
      if (stopped || !status) return
      setInstruments([...new Set(status.datasets.map((d) => d.instrument).filter((ref) => ASHARE.test(ref)))].sort())
    })
    return () => {
      stopped = true
    }
  }, [round])

  const health = data.health
  const groups = useMemo<HealthGroup[]>(
    () =>
      health && health.warehouse !== 'none'
        ? KIND_ORDER.flatMap((kind) => health.groups.filter((group) => group.kind === kind))
        : [],
    [health],
  )
  const issues = useMemo(() => groups.flatMap((group) => group.issues), [groups])
  // 体检重跑以后，勾选只留还在的（渲染时按新的结果调，不另开 effect）
  const [seen, setSeen] = useState(issues)
  if (seen !== issues) {
    setSeen(issues)
    setSelected((prev) => keepSelected(prev, issues))
  }

  const showName = issues.some((issue) => info(issue.instrument).name !== null)
  const statusOf = new Map<string, BatchState>(batch?.map((item) => [item.issue.id, item.status]) ?? [])

  const runBatch = async () => {
    const chosen = issues.filter((issue) => selected.has(issue.id))
    if (chosen.length === 0) return
    stop.current = false
    // 逐条的状态写进这一份本地数组，每改一条给界面一份新副本（不重新赋值局部变量：React Compiler 的 immutability 检查）
    const items: BatchItem[] = chosen.map((issue) => ({ issue, status: { state: 'queued' } }))
    setBatch([...items])
    setBatchRunning(true)
    const set = (index: number, status: BatchState) => {
      items[index] = { ...items[index], status }
      setBatch([...items])
    }
    for (let i = 0; i < items.length; i++) {
      if (stop.current) {
        set(i, { state: 'done', reply: { ok: false, error: 'stopped' } })
        continue
      }
      set(i, { state: 'running' })
      set(i, { state: 'done', reply: await dataHealthClient.refetch(items[i].issue) })
    }
    setBatchRunning(false)
    setSelected(new Set())
    rerun()
  }

  if (!health || health.warehouse === 'none')
    return (
      <div className="kc-data">
        <HealthScroll>
          {health ? (
            <PanelState title={t`没有本地仓库`} actions={<Button onClick={rerun}>{t`重新体检`}</Button>}>
              <p>{t`本机服务没有本地仓库（没给数据目录），没有可体检的数据。`}</p>
            </PanelState>
          ) : data.failed ? (
            <PanelState title={t`没有连上本机服务`}>
              <p>{t`请用桌面版或本机服务运行`}</p>
            </PanelState>
          ) : (
            <PanelState title={t`正在体检`} />
          )}
        </HealthScroll>
      </div>
    )

  const readOnly = health.warehouse === 'read-only'
  const profile = health.profile
  const tally = batch ? tallyOf(batch) : null
  const problems = profile.badRows + profile.snapshotRows + profile.minuteGaps
  const groupId = (kind: HealthIssueKind) => `${idBase}-${kind}`
  const jump = (kind: HealthIssueKind) =>
    document.getElementById(groupId(kind))?.scrollIntoView({ block: 'start', behavior: 'auto' })
  const count = (value: number, kind: HealthIssueKind): StatItem => ({
    id: kind,
    label: text.kindName(kind),
    value,
    tone: value > 0 ? TONE_OF[kind] : 'muted',
    ...(value > 0 ? { onSelect: () => jump(kind), ariaLabel: t`${text.kindName(kind)} ${value}，跳到这一组` } : {}),
  })
  const stats: StatItem[] = [
    {
      id: 'coverage',
      label: t`覆盖区间`,
      value: profile.coverage ? `${profile.coverage.from} ~ ${profile.coverage.to}` : '—',
      hint: profile.coverage ? t`日 K，交易所当地日` : t`还没有日 K`,
      wide: true,
    },
    { id: 'days', label: t`交易日数`, value: profile.tradingDays, hint: t`按 A 股交易日历` },
    count(profile.badRows, 'bad-row'),
    count(profile.snapshotRows, 'snapshot'),
    count(profile.minuteGaps, 'minute-gap'),
    { ...count(profile.haltedDays, 'halted'), hint: t`不算坏数据` },
  ]

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const check = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const show = (issue: Pick<HealthIssue, 'instrument' | 'date'>) => {
    const done = showDayOnChart(ctx, issue)
    setNotice(done.ok ? null : done.message)
  }

  const groupDescription = (kind: HealthIssueKind) =>
    kind === 'bad-row'
      ? t`日 K 的数不合判据：零价负价、高低价颠倒、缺值、不是交易日`
      : kind === 'snapshot'
        ? t`15:30 定版前写进仓库的日 K`
        : kind === 'minute-gap'
          ? t`分钟线不足应有根数的 90%`
          : t`停牌不算坏行，不能重取`

  return (
    <div className="kc-data kc-health" aria-busy={data.running}>
      <div className="kc-data-bar">
        <Select
          value={instrument ?? ALL}
          options={[[ALL, t`全部 A 股序列`], ...instruments.map((ref) => [ref, ref] as const)]}
          onValue={(value) => setInstrument(value === ALL ? null : value)}
          label={t`体检哪个品种`}
          disabled={batchRunning}
        />
        <span className="kc-data-summary">
          {health.series === 0 ? t`没有 A 股序列` : t`${health.series} 个 A 股序列 · 体检于 ${formatTime(health.at)}`}
          {health.skipped > 0 && (
            <span className="kc-data-muted">{t` · 另有 ${health.skipped} 个别的序列不在体检范围`}</span>
          )}
        </span>
        {data.failed && (
          <span className="kc-data-stale" role="alert">
            {t`读不到本机服务。停在 ${formatTime(health.at)}`}
          </span>
        )}
        {readOnly && (
          <span className="kc-data-muted">
            {health.lockProblem === 'no_hard_links'
              ? t`仓库只读：磁盘不支持硬链接，请换 NTFS、ext4 或 APFS`
              : health.lockProblem === 'lock_failed'
                ? t`仓库只读：写入锁建不了，自动重试`
                : t`仓库只读：别的进程持有写入锁，只能看不能重取`}
          </span>
        )}
        <Button size="sm" onClick={rerun} disabled={data.running || batchRunning}>
          {data.running ? t`正在体检…` : t`重新体检`}
        </Button>
      </div>
      {notice && (
        <p className="kc-health-notice" role="alert">
          {notice}
        </p>
      )}
      {health.series === 0 && !archived ? (
        <HealthScroll>
          <PanelState title={instrument ? t`这个品种没有可体检的数据` : t`仓库里还没有 A 股的日 K 或分钟 K`}>
            <p>{t`打开 A 股图表或加自选，存好后可体检`}</p>
          </PanelState>
        </HealthScroll>
      ) : (
        <HealthScroll>
          {health.series === 0 ? (
            // 没有 K 线、只有每日存档（#3027 评审）：日 K 体检这块写一行空态，下面的覆盖与停更照样列存档表
            <p className="kc-coverage-note kc-data-muted">
              <strong>{instrument ? t`这个品种没有可体检的数据` : t`仓库里还没有 A 股的日 K 或分钟 K`}</strong>{' '}
              {t`打开 A 股图表或加自选，存好后可体检`}
            </p>
          ) : (
            <>
              <StatStrip items={stats} label={t`体检画像`} />
              {(batch || selected.size > 0) && (
                <div className="kc-health-batch">
                  {batch && tally ? (
                    <>
                      <BatchProgress
                        title={batchRunning ? t`批量重取` : t`批量重取完了`}
                        done={tally.done}
                        total={tally.total}
                        tone={
                          batchRunning
                            ? 'neutral'
                            : tally.fixed === tally.total
                              ? 'ok'
                              : tally.fixed > 0
                                ? 'warn'
                                : 'danger'
                        }
                        progressLabel={t`批量重取的进度`}
                        summary={t`修好 ${tally.fixed} · 源数据没变 ${tally.still} · 没取到 ${tally.missed} · 没取 ${tally.refused}`}
                        actions={
                          batchRunning ? (
                            <Button size="sm" onClick={() => (stop.current = true)}>
                              {t`停下`}
                            </Button>
                          ) : (
                            <Button size="sm" onClick={() => setBatch(null)}>
                              {t`收起`}
                            </Button>
                          )
                        }
                      />
                      <ol className="kc-health-log" aria-label={t`逐项结果`}>
                        {batch.map((item) => (
                          <li
                            key={item.issue.id}
                            data-outcome={
                              item.status.state === 'done' ? outcomeOf(item.status.reply) : item.status.state
                            }
                          >
                            <span className="kc-health-instrument">{item.issue.instrument}</span>
                            {showName && (
                              <span className="kc-health-name" title={info(item.issue.instrument).name ?? undefined}>
                                {info(item.issue.instrument).name ?? ''}
                              </span>
                            )}
                            <span className="kc-health-date">{item.issue.date}</span>
                            <span className="kc-data-muted">{text.kindName(item.issue.kind)}</span>
                            <span className="kc-health-log-result">
                              {item.status.state === 'queued' ? (
                                t`排队`
                              ) : item.status.state === 'running' ? (
                                <Skeleton shape="inline" label={t`正在取…`} />
                              ) : (
                                text.result(item.status.reply)
                              )}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </>
                  ) : (
                    <div className="kc-health-select">
                      <span>{t`已选 ${selected.size} 条`}</span>
                      <Button size="sm" variant="primary" disabled={readOnly} onClick={() => void runBatch()}>
                        {t`批量重取`}
                      </Button>
                      <Button size="sm" onClick={() => setSelected(new Set())}>
                        {t`清除选择`}
                      </Button>
                      <span className="kc-data-muted">{t`按原来源重取那一天`}</span>
                    </div>
                  )}
                </div>
              )}
              {problems === 0 && (
                <div className="kc-health-pass" role="status">
                  <strong>{t`体检全过`}</strong>
                  <span>{t`${profile.tradingDays} 个交易日日 K 与分钟 K 正常`}</span>
                  {profile.haltedDays > 0 && (
                    <span className="kc-data-muted">{t`另有 ${profile.haltedDays} 处停牌，单列在下面`}</span>
                  )}
                </div>
              )}
              {groups
                .filter((group) => group.total > 0)
                .map((group) => {
                  const visible = group.issues.slice(0, shown[group.kind] ?? PAGE_ROWS)
                  const selectable = group.issues.filter(canRefetch)
                  const all = selectable.length > 0 && selectable.every((issue) => selected.has(issue.id))
                  const hidden = group.total - group.issues.length
                  return (
                    <section
                      key={group.kind}
                      id={groupId(group.kind)}
                      className="kc-health-group"
                      data-kind={group.kind}
                      data-tone={KIND_TONE[group.kind]}
                      aria-label={text.kindName(group.kind)}
                    >
                      <header className="kc-health-group-head">
                        <span className="kc-health-check">
                          {selectable.length > 0 && (
                            <Checkbox
                              checked={all}
                              disabled={readOnly || batchRunning}
                              label={t`全选「${text.kindName(group.kind)}」`}
                              onChange={(on) =>
                                setSelected((prev) => {
                                  const next = new Set(prev)
                                  for (const issue of selectable) {
                                    if (on) next.add(issue.id)
                                    else next.delete(issue.id)
                                  }
                                  return next
                                })
                              }
                            />
                          )}
                        </span>
                        <h4>{text.kindName(group.kind)}</h4>
                        <span className="kc-data-muted">{groupDescription(group.kind)}</span>
                      </header>
                      <ul className="kc-health-list">
                        {visible.map((issue) => (
                          <HealthIssueRow
                            key={issue.id}
                            issue={issue}
                            checked={selected.has(issue.id)}
                            onCheck={(on) => check(issue.id, on)}
                            expanded={expanded.has(issue.id)}
                            onToggle={() => toggleExpanded(issue.id)}
                            batch={statusOf.get(issue.id)}
                            onShow={() => show(issue)}
                            canSelect={!readOnly && !batchRunning}
                            name={info(issue.instrument).name}
                            showName={showName}
                            precision={info(issue.instrument).precision}
                          />
                        ))}
                      </ul>
                      {(visible.length < group.issues.length || hidden > 0) && (
                        <p className="kc-health-more kc-data-muted">
                          {t`显示了 ${visible.length} 条，共 ${group.total} 条。`}
                          {hidden > 0 && t`另有 ${hidden} 条未列出（最多 ${group.issues.length} 条）`}
                          {visible.length < group.issues.length && (
                            <Button
                              size="sm"
                              onClick={() =>
                                setShown((prev) => ({ ...prev, [group.kind]: visible.length + PAGE_ROWS }))
                              }
                            >
                              {t`再显示 ${Math.min(PAGE_ROWS, group.issues.length - visible.length)} 条`}
                            </Button>
                          )}
                        </p>
                      )}
                    </section>
                  )
                })}
            </>
          )}
          <CoverageSection
            state={coverage}
            instrument={instrument}
            info={info}
            onShow={show}
            chartSymbol={ctx.instance.symbol}
          />
        </HealthScroll>
      )}
    </div>
  )
}
