// SPDX-License-Identifier: AGPL-3.0-only
import { ChangeText } from '@katana-ui/react/quant'
import { StreakBadge } from '@katana-ui/react/cn'
import { DataGrid, DataGridHostProvider, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import {
  pulseLists,
  sortBoards,
  type BoardSort,
  type BoardStat,
  type LeaderFactor,
  type ScoredMember,
} from '@katanaview/market/cn-board-strength'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Problem } from '../../i18n/problem'
import { Loading } from '../../ui/Loading'
import { ReasonText } from '../../ui/ReasonText'
import { useGridCountTexts } from '../../ui/grid-texts'
import { Segmented } from '../../ui/Segmented'
import { PULSE_SIZE, type BoardType } from '../board-strength-model'
import { cnAmountText } from '../format'
import type { BoardStrengthData, FetchReason } from '../use-board-strength'
import { cnLabelsFor } from './cn-labels'
import { ContributionBar } from './ContributionBar'
import { useTableDensity } from './density'
import '../../styles/board-strength.css'

// 「概念强度」件的画法（#2856，TSP L13 领涨主线与领跌方向、L14 概念矩阵，版式照 TSP concept-analysis/Page.tsx 的 PulseList 与 ConceptRail、
// 龙头分拆解，提交 039b859，2026-12-15 读；没有抄它的代码与样式）：
// 上面一条：概念 / 行业、取了几个板块、缺项与覆盖率的提示；接着两榜并排（窄格上下叠）：每个板块写强度、均涨幅、上涨占比（带涨平跌三段条）、前三龙头；
// 再下面是板块矩阵（KatanaUI 的 DataGrid），按强度 / 涨幅 / 龙头 / 成交 / 跌幅切换；最下面是选中板块的成分，按龙头分排，龙头分画 6 段拆解条，
// 悬停一段出小卡写每项的原值、分、权重与贡献。点板块写进联动组的板块，点股票换联动组的品种。涨跌色只用 --pnl-up / --pnl-down（跟全局的涨跌配色）。
// 算分在市场包 cn-board-strength.ts，取数在 use-board-strength.ts。

/**
 * 龙头分各因子的颜色：KatanaUI 分类色里不带红、绿的几个（--series-2 蓝、--series-6 青、--series-4 紫、--series-5 赭黄）加两级灰。
 * 不用 --series-1（橙红）、--series-3（绿）、--series-7（玫红）：A 股红涨绿跌下会被读成涨跌（#2857 审阅）。量比在我们的数据源里总是缺，给最淡的灰。
 */
const FACTOR_COLORS: Readonly<Record<LeaderFactor, string>> = {
  momentum: 'var(--series-2)',
  turnover: 'var(--series-6)',
  amount: 'var(--series-4)',
  cap: 'var(--series-5)',
  volume: 'var(--series-other)',
  boards: 'var(--ink-200)',
}

/** 成分表最多画几行（大板块近 400 只）。依据：TSP 的 MAX_RENDERED_STOCKS 160（Page.tsx 33 行）；多出的写「另有 N 只」。 */
const MEMBER_ROWS = 160

export type BoardStrengthViewProps = {
  /** 资金流向表（板块名单）的状态：在取、出错（reason）、取到了。 */
  status: 'loading' | 'error' | 'ready'
  reason?: string | Problem | null
  boardType: BoardType
  onBoardType?: (type: BoardType) => void
  sort: BoardSort
  onSort?: (sort: BoardSort) => void
  data: BoardStrengthData
  /** 联动组里选着的板块（名字）。 */
  linked: string | null
  onPickBoard?: (name: string) => void
  onPickSymbol?: (symbol: string) => void
}

type Hover = { symbol: string; factor: string | null; left: number; top: number }

const pct = (value: number | null, digits = 0) => (value === null ? '—' : `${(value * 100).toFixed(digits)}%`)
const score = (value: number | null) => (value === null ? '—' : value.toFixed(0))

export function BoardStrengthView(props: BoardStrengthViewProps) {
  const { t, i18n } = useLingui()
  const density = useTableDensity()
  const { data } = props
  const [picked, setPicked] = useState<string | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  // 列放不下时表头的「+N 列」胶囊用我们的文案（KatanaUI 默认英文），同分析表（DataTable.tsx）。
  const gridHost = { texts: useGridCountTexts() }

  const factorLabel: Readonly<Record<LeaderFactor, string>> = {
    momentum: t`涨幅`,
    turnover: t`换手`,
    amount: t`成交额`,
    cap: t`市值`,
    volume: t`量比`,
    boards: t`连板`,
  }
  const reasonText = (reason: FetchReason) =>
    'missing' in reason ? t`没有连接提供数据集 ${reason.missing}` : reason.message

  const { leading, falling } = useMemo(() => pulseLists(data.stats, PULSE_SIZE), [data.stats])
  const sorted = useMemo(() => sortBoards(data.stats, props.sort), [data.stats, props.sort])
  const byName = (name: string | null) => (name === null ? undefined : data.stats.find((stat) => stat.name === name))
  // 选中的板块只来自两处：在这一页点过的（点的同时写进了联动组），或联动组里的板块（在这一页的板块里时）。不自己挑一个默认的：
  // 自己挑的写不进联动组（联动只在用户点了之后写），面板头的「联动板块」就会跟下面的详情对不上（#2857 审阅）。
  // 换概念 / 行业、或联动组的板块被别处换了，点过的作废，重新跟着联动组走。
  const [seen, setSeen] = useState({ type: props.boardType, linked: props.linked })
  if (seen.type !== props.boardType || seen.linked !== props.linked) {
    setSeen({ type: props.boardType, linked: props.linked })
    if (picked !== props.linked) setPicked(null)
  }
  const selected = byName(picked) ?? byName(props.linked) ?? null
  const linkedName = props.linked
  const pick = (name: string) => {
    setPicked(name)
    props.onPickBoard?.(name)
  }

  const done = data.entries.filter((entry) => entry.status !== 'loading').length
  const failed = data.entries.flatMap((entry) => (entry.status === 'error' ? [entry] : []))
  const missing = new Set(data.stats.flatMap((stat) => stat.missing))
  const partial = data.stats.filter((stat) => stat.coverage !== null && stat.coverage < 1)

  const bar = (
    <div className="kc-bs-bar">
      <Segmented
        size="sm"
        label={t`板块类型`}
        value={props.boardType}
        options={[
          ['concept', t`概念`],
          ['industry', t`行业`],
        ]}
        onValue={(value) => props.onBoardType?.(value === 'industry' ? 'industry' : 'concept')}
      />
      {props.status === 'ready' && data.candidates.length > 0 && (
        <span className="kc-bs-progress" data-testid="bs-progress">
          {done < data.candidates.length
            ? t`正在取板块成分 ${done} / ${data.candidates.length}`
            : t`${data.stats.length} 个板块`}
        </span>
      )}
    </div>
  )

  if (props.status !== 'ready')
    return (
      <div className="kc-bs" data-testid="board-strength">
        {bar}
        {props.status === 'error' ? (
          <p className="kc-bs-empty is-error">{props.reason ? <ReasonText reason={props.reason} /> : '—'}</p>
        ) : (
          <div data-testid="bs-loading">
            <Loading pending label={t`正在取板块名单`}>
              {null}
            </Loading>
          </div>
        )}
      </div>
    )

  if (data.candidates.length === 0)
    return (
      <div className="kc-bs" data-testid="board-strength">
        {bar}
        <p className="kc-bs-empty">{t`资金流向表里没有板块`}</p>
      </div>
    )

  const notes: string[] = []
  if (missing.size > 0) {
    const list = [...missing].map((factor) => factorLabel[factor]).join(t`、`)
    notes.push(t`龙头分缺 ${list}：缺的项不进分，权重在其余几项之间重新分配，悬停拆解条看每只按几项算`)
  }
  if (data.streak.status === 'error') {
    const why = reasonText(data.streak.reason)
    notes.push(t`涨停池没取到（${why}），涨停的票不知道连板数`)
  }
  if (partial.length > 0) notes.push(t`${partial.length} 个板块有成分没有行情，覆盖率不到 100%（矩阵「覆盖」列）`)
  if (failed.length > 0) {
    const names = failed
      .map((entry) => {
        const name = entry.candidate.name
        const why = reasonText(entry.reason)
        return t`${name}（${why}）`
      })
      .join(t`、`)
    notes.push(t`${failed.length} 个板块没取到成分：${names}`)
  }

  const loadingBoards = data.stats.length === 0 && done < data.candidates.length

  return (
    <DataGridHostProvider value={gridHost}>
      <div className="kc-bs" data-testid="board-strength">
        {bar}
        <p className="kc-bs-scope">
          {t`只算资金流向表里涨幅最高与最低的各 ${PULSE_SIZE} 个板块（加联动组选着的），不是全部板块：每个板块的成分要单独取一次。`}
        </p>
        {notes.length > 0 && (
          <ul className="kc-bs-notes" data-testid="bs-notes">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {loadingBoards ? (
          <div data-testid="bs-loading">
            <Loading pending label={t`正在取板块成分`}>
              {null}
            </Loading>
          </div>
        ) : (
          <>
            <div className="kc-bs-pulse">
              <PulseList
                title={t`领涨主线`}
                tone="up"
                items={leading}
                selected={selected?.name ?? null}
                onPick={pick}
                onPickSymbol={props.onPickSymbol}
              />
              <PulseList
                title={t`领跌方向`}
                tone="down"
                items={falling}
                selected={selected?.name ?? null}
                onPick={pick}
                onPickSymbol={props.onPickSymbol}
              />
            </div>
            <section className="kc-bs-section" data-testid="bs-matrix">
              <div className="kc-bs-head">
                <h3>{props.boardType === 'industry' ? t`行业矩阵` : t`概念矩阵`}</h3>
                <Segmented
                  size="sm"
                  label={t`排序`}
                  value={props.sort}
                  options={[
                    ['strength', t`强度`],
                    ['change', t`涨幅`],
                    ['leader', t`龙头`],
                    ['amount', t({ message: '成交', context: '板块矩阵的排序：按成交额' })],
                    ['drop', t`跌幅`],
                  ]}
                  onValue={(value) => props.onSort?.(value as BoardSort)}
                />
              </div>
              <DataGrid<MatrixRow>
                columns={MATRIX_COLUMNS}
                layout={matrixLayout({
                  rank: '#',
                  name: t({ message: '板块', context: '板块矩阵的列头' }),
                  strength: t`强度`,
                  change: t`均涨幅`,
                  upRate: t`上涨占比`,
                  strong: t`强势股`,
                  amount: t`成交额`,
                  leader: t`龙头`,
                  risk: t`风险`,
                  coverage: t`覆盖`,
                })}
                rows={sorted.map((stat, index) => ({ stat, rank: index + 1 }))}
                rowId={(row) => row.stat.name}
                label={t`板块矩阵`}
                presorted
                fit
                stretch
                density={density}
                interactive
                onOpen={(row) => pick(row.stat.name)}
                isOpened={(row) => row.stat.name === selected?.name}
                rowProps={(row) => ({ 'data-board': row.stat.name })}
              />
            </section>
            {selected === null && (
              <p className="kc-bs-empty" data-testid="bs-members-empty">
                {linkedName
                  ? t`联动组的板块「${linkedName}」不在这一页取到的板块里；点上面一个板块看它的成分`
                  : t`点上面一个板块看它的成分，同时写进联动组`}
              </p>
            )}
            {selected && (
              <Members
                stat={selected}
                density={density}
                factorLabel={factorLabel}
                hover={hover}
                onHover={setHover}
                onPickSymbol={props.onPickSymbol}
              />
            )}
          </>
        )}
        {hover &&
          selected &&
          createPortal(
            <LeaderCard
              member={selected.members.find((member) => member.symbol === hover.symbol)}
              factor={hover.factor}
              left={hover.left}
              top={hover.top}
              factorLabel={factorLabel}
              locale={i18n.locale}
            />,
            document.body,
          )}
      </div>
    </DataGridHostProvider>
  )
}

/** 一榜（领涨主线或领跌方向）：每行名次、板块名、强度、均涨幅、上涨占比（涨平跌三段条）、前三龙头。 */
function PulseList({
  title,
  tone,
  items,
  selected,
  onPick,
  onPickSymbol,
}: {
  title: string
  tone: 'up' | 'down'
  items: readonly BoardStat[]
  selected: string | null
  onPick: (name: string) => void
  onPickSymbol?: (symbol: string) => void
}) {
  const { t } = useLingui()
  return (
    <section className={`kc-bs-list is-${tone}`} data-testid={`bs-${tone === 'up' ? 'leading' : 'falling'}`}>
      <h3>{title}</h3>
      {items.length === 0 ? (
        <p className="kc-bs-empty">{tone === 'up' ? t`今天取到的板块都没涨` : t`今天取到的板块都没跌`}</p>
      ) : (
        <ol>
          {items.map((item, index) => {
            const priced = item.priced || 1
            const leaders = item.members.filter((member) => member.leader.score !== null).slice(0, 3)
            return (
              <li
                key={item.name}
                className={`kc-bs-item${item.name === selected ? ' is-picked' : ''}`}
                data-board={item.name}
              >
                <button type="button" className="kc-bs-item-main" onClick={() => onPick(item.name)}>
                  <span className="kc-bs-rank">{index + 1}</span>
                  <span className="kc-bs-name">{item.name}</span>
                  <span className="kc-bs-num" data-slot="strength" aria-label={t`强度`}>
                    {score(item.strength.score)}
                  </span>
                  <span className="kc-bs-num kc-bs-change">
                    {item.avgChange === null ? '—' : <ChangeText value={item.avgChange} />}
                  </span>
                  <span className="kc-bs-num kc-bs-up" aria-label={t`上涨占比`}>
                    {pct(item.upRate)}
                  </span>
                  <span className="kc-bs-split" aria-hidden="true">
                    <i className="is-up" style={{ width: `${(item.up / priced) * 100}%` }} />
                    <i className="is-flat" style={{ width: `${(item.flat / priced) * 100}%` }} />
                    <i className="is-down" style={{ width: `${(item.down / priced) * 100}%` }} />
                  </span>
                  {item.coverage !== null && item.coverage < 1 && (
                    <span className="kc-bs-cover" title={t`有行情的成分 ${item.priced} / ${item.count}`}>
                      {pct(item.coverage)}
                    </span>
                  )}
                </button>
                <span className="kc-bs-leaders">
                  {leaders.map((member, at) => (
                    <button
                      key={member.symbol}
                      type="button"
                      className={`kc-bs-chip${at === 0 ? ' is-first' : ''}`}
                      data-symbol={member.symbol}
                      onClick={() => onPickSymbol?.(member.symbol)}
                    >
                      <span className="kc-bs-chip-name">{member.name}</span>
                      {member.changePercent !== null && <ChangeText value={member.changePercent} />}
                    </button>
                  ))}
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

type MatrixRow = { stat: BoardStat; rank: number }

const MATRIX_COLUMNS: readonly GridColumn<MatrixRow>[] = [
  { id: 'rank', type: 'number', value: (row) => row.rank, priority: 9 },
  { id: 'name', type: 'text', rowHeader: true, value: (row) => row.stat.name, priority: 1 },
  { id: 'strength', type: 'number', value: (row) => row.stat.strength.score, format: { digits: 0 }, priority: 2 },
  { id: 'change', type: 'change', value: (row) => row.stat.avgChange, priority: 3 },
  {
    id: 'upRate',
    type: 'custom',
    text: (row) => pct(row.stat.upRate),
    sort: (row) => row.stat.upRate ?? undefined,
    cell: (row) => <span className="kc-bs-cell-num">{pct(row.stat.upRate)}</span>,
    priority: 4,
  },
  { id: 'strong', type: 'number', value: (row) => row.stat.strong, priority: 7 },
  { id: 'amount', type: 'cnAmount', value: (row) => row.stat.totalAmount, priority: 5 },
  {
    id: 'leader',
    type: 'custom',
    text: (row) => (row.stat.leader ? `${row.stat.leader.name} ${score(row.stat.leader.leader.score)}` : '—'),
    cell: (row) =>
      row.stat.leader ? (
        <span className="kc-bs-cell-leader">
          <span className="kc-bs-cell-leader-name">{row.stat.leader.name}</span>
          <span className="kc-bs-cell-num">{score(row.stat.leader.leader.score)}</span>
        </span>
      ) : (
        '—'
      ),
    priority: 6,
  },
  { id: 'risk', type: 'number', value: (row) => row.stat.risk.score, format: { digits: 0 }, priority: 8 },
  {
    id: 'coverage',
    type: 'custom',
    text: (row) => `${row.stat.priced}/${row.stat.count}`,
    cell: (row) => (
      <span className={`kc-bs-cell-num${row.stat.coverage !== null && row.stat.coverage < 1 ? ' is-partial' : ''}`}>
        {row.stat.priced}/{row.stat.count}
      </span>
    ),
    priority: 10,
  },
]

/** 矩阵的列摆法；表头的字由组件按界面语言给（Lingui 的 t 只在组件里用）。 */
const matrixLayout = (labels: Readonly<Record<string, string>>): GridColumnLayout[] =>
  (
    [
      ['rank', 28],
      ['name', 120],
      ['strength', 48],
      ['change', 64],
      ['upRate', 64, 'end'],
      ['strong', 52],
      ['amount', 76],
      ['leader', 110],
      ['risk', 44],
      ['coverage', 56, 'end'],
    ] as const
  ).map(([id, width, align]) => ({ id, label: labels[id] ?? id, width, visible: true, ...(align ? { align } : {}) }))

type MemberRow = {
  member: ScoredMember
  rank: number
  /** 拆解条的读屏名与「按几项算」的字（按界面语言算好放在行上：列定义是模块级常量）。 */
  barLabel: string
  usedText: string
  stLabel: string
  streakLabels: ReturnType<typeof cnLabelsFor>['streak']
  onHover: (key: string | null, target: HTMLElement | null) => void
}

const MEMBER_COLUMNS: readonly GridColumn<MemberRow>[] = [
  { id: 'rank', type: 'number', value: (row) => row.rank, priority: 9 },
  {
    id: 'name',
    type: 'custom',
    rowHeader: true,
    text: (row) => row.member.name,
    cell: (row) => (
      <span className="kc-bs-cell-stock">
        <span className="kc-bs-cell-stock-name">{row.member.name}</span>
        {row.member.st && <span className="k-cn-chip kc-bs-st">{row.stLabel}</span>}
        {(row.member.streak ?? 0) > 0 && <StreakBadge streak={row.member.streak} labels={row.streakLabels} />}
      </span>
    ),
    priority: 1,
  },
  { id: 'change', type: 'change', value: (row) => row.member.changePercent, priority: 3 },
  {
    id: 'turnover',
    type: 'number',
    value: (row) => row.member.turnoverRate,
    format: { digits: 2, unit: '%' },
    priority: 6,
  },
  { id: 'amount', type: 'cnAmount', value: (row) => row.member.amount, priority: 5 },
  {
    id: 'cap',
    type: 'cnAmount',
    value: (row) => row.member.floatMarketCap ?? row.member.marketCap,
    priority: 7,
  },
  {
    id: 'score',
    type: 'custom',
    text: (row) => `${score(row.member.leader.score)} ${row.usedText}`,
    sort: (row) => row.member.leader.score ?? undefined,
    cell: (row) => (
      <span className="kc-bs-cell-score">
        <span className="kc-bs-cell-num">{score(row.member.leader.score)}</span>
        {row.member.leader.score !== null && row.member.leader.used < 6 && (
          <span className="kc-bs-used">{row.usedText}</span>
        )}
      </span>
    ),
    priority: 2,
  },
  {
    id: 'parts',
    type: 'custom',
    text: () => '',
    cell: (row) =>
      row.member.leader.score === null ? (
        '—'
      ) : (
        <ContributionBar
          max={100}
          label={row.barLabel}
          parts={row.member.leader.parts.map((part) => ({
            key: part.factor,
            label: part.factor,
            value: part.contribution,
            color: FACTOR_COLORS[part.factor],
          }))}
          onActive={row.onHover}
        />
      ),
    priority: 4,
  },
]

/** 成分表的列摆法；表头的字由组件给。 */
const memberLayout = (labels: Readonly<Record<string, string>>): GridColumnLayout[] =>
  (
    [
      ['rank', 28],
      ['name', 120],
      ['change', 64],
      ['turnover', 56],
      ['amount', 72],
      ['cap', 76],
      ['score', 64, 'end'],
      ['parts', 110],
    ] as const
  ).map(([id, width, align]) => ({ id, label: labels[id] ?? id, width, visible: true, ...(align ? { align } : {}) }))

/** 选中板块的成分：头上一行写这个板块的读数，下面是按龙头分排的成分表。 */
function Members({
  stat,
  density,
  factorLabel,
  hover,
  onHover,
  onPickSymbol,
}: {
  stat: BoardStat
  density: 'compact' | 'default'
  factorLabel: Readonly<Record<LeaderFactor, string>>
  hover: Hover | null
  onHover: (hover: Hover | null) => void
  onPickSymbol?: (symbol: string) => void
}) {
  const { t, i18n } = useLingui()
  const streakLabels = cnLabelsFor(i18n.locale).streak
  const shown = stat.members.slice(0, MEMBER_ROWS)
  const lack = t`缺`
  const comma = t`、`
  const rows = shown.map((member, index): MemberRow => {
    const total = score(member.leader.score)
    const used = member.leader.used
    const list = member.leader.parts
      .map((part) => `${factorLabel[part.factor]} ${part.contribution === null ? lack : part.contribution.toFixed(1)}`)
      .join(comma)
    return {
      member,
      rank: index + 1,
      barLabel: t`龙头分 ${total}，按 ${used}/6 项算：${list}`,
      usedText: t`${used}/6 项`,
      stLabel: 'ST',
      streakLabels,
      onHover: (key, target) => {
        if (target === null) return onHover(null)
        const box = (target.closest('.kc-cb') ?? target).getBoundingClientRect()
        onHover({ symbol: member.symbol, factor: key, left: box.left, top: box.bottom + 4 })
      },
    }
  })
  return (
    <section className="kc-bs-section" data-testid="bs-members" data-board={stat.name}>
      <div className="kc-bs-head">
        <h3>{stat.name}</h3>
        <span className="kc-bs-readouts">
          <span>
            {t`强度`} <b>{score(stat.strength.score)}</b>
          </span>
          <span>
            {t`均涨`} <b>{stat.avgChange === null ? '—' : <ChangeText value={stat.avgChange} />}</b>
          </span>
          <span>
            {t`中位`} <b>{stat.medianChange === null ? '—' : <ChangeText value={stat.medianChange} />}</b>
          </span>
          <span>
            {t`上涨占比`} <b>{pct(stat.upRate)}</b>
          </span>
          <span>
            {t`风险`} <b>{score(stat.risk.score)}</b>
          </span>
          <span className={stat.coverage !== null && stat.coverage < 1 ? 'is-partial' : undefined}>
            {t`覆盖`} <b>{`${stat.priced}/${stat.count}`}</b>
          </span>
        </span>
      </div>
      <p className="kc-bs-legend" aria-hidden="true">
        {(Object.keys(FACTOR_COLORS) as LeaderFactor[]).map((factor) => (
          <span key={factor}>
            <i style={{ background: FACTOR_COLORS[factor] }} />
            {factorLabel[factor]}
          </span>
        ))}
      </p>
      {rows.length === 0 ? (
        <p className="kc-bs-empty">{t`这个板块没有成分`}</p>
      ) : (
        <DataGrid<MemberRow>
          columns={MEMBER_COLUMNS}
          layout={memberLayout({
            rank: '#',
            name: t`股票`,
            change: t`涨跌幅`,
            turnover: t`换手`,
            amount: t`成交额`,
            cap: t`流通市值`,
            score: t`龙头分`,
            parts: t`拆解`,
          })}
          rows={rows}
          rowId={(row) => row.member.symbol}
          label={t`板块成分`}
          presorted
          fit
          stretch
          density={density}
          interactive
          onOpen={(row) => onPickSymbol?.(row.member.symbol)}
          rowProps={(row) => ({
            'data-symbol': row.member.symbol,
            className: hover?.symbol === row.member.symbol ? 'is-hover' : undefined,
          })}
        />
      )}
      {stat.members.length > MEMBER_ROWS && (
        <p className="kc-bs-more">{t`只列龙头分前 ${MEMBER_ROWS} 只，另有 ${stat.members.length - MEMBER_ROWS} 只`}</p>
      )}
    </section>
  )
}

/** 拆解条的悬停卡：每项的原值、分（0–1 压到 0–100）、权重与贡献；缺的写缺。 */
function LeaderCard({
  member,
  factor,
  left,
  top,
  factorLabel,
  locale,
}: {
  member: ScoredMember | undefined
  factor: string | null
  left: number
  top: number
  factorLabel: Readonly<Record<LeaderFactor, string>>
  locale: string
}) {
  const { t } = useLingui()
  if (!member) return null
  const streakLabels = cnLabelsFor(locale).streak
  const raw = (key: LeaderFactor, value: number | null): string => {
    if (value === null) return '—'
    switch (key) {
      case 'momentum':
        return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`
      case 'turnover':
        return `${value.toFixed(2)}%`
      case 'amount':
      case 'cap':
        return cnAmountText(value)
      case 'volume':
        return value.toFixed(2)
      case 'boards':
        return value === 0 ? '0' : value === 1 ? streakLabels.first : streakLabels.boards(value)
    }
  }
  const why = (key: LeaderFactor): string => {
    if (key === 'volume') return t`数据源没有量比`
    if (key === 'boards') return member.limitUp === true ? t`涨停池里没有它的连板数` : t`涨停池没取到，不知道是不是连板`
    return t`数据源没给`
  }
  return (
    <div className="kc-bs-card" style={{ left, top }} role="tooltip" data-testid="bs-card">
      <div className="kc-bs-card-head">
        <span>{member.name}</span>
        <span>
          {t`龙头分`} {score(member.leader.score)} · {t`按 ${member.leader.used}/6 项算`}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th />
            <th>{t`原值`}</th>
            <th>{t`分`}</th>
            <th>{t`权重`}</th>
            <th>{t`贡献`}</th>
          </tr>
        </thead>
        <tbody>
          {member.leader.parts.map((part) => (
            <tr
              key={part.factor}
              className={`${part.factor === factor ? 'is-hot' : ''}${part.value === null ? ' is-missing' : ''}`}
              data-factor={part.factor}
            >
              <th>
                <i style={{ background: FACTOR_COLORS[part.factor] }} />
                {factorLabel[part.factor]}
              </th>
              {part.value === null ? (
                <td colSpan={4} className="kc-bs-card-why">
                  {t`缺，不进分：${why(part.factor)}`}
                </td>
              ) : (
                <>
                  <td>{raw(part.factor, part.raw)}</td>
                  <td>{(part.value * 100).toFixed(0)}</td>
                  <td>{`${(part.weight * 100).toFixed(0)}%`}</td>
                  <td>{part.contribution === null ? '—' : part.contribution.toFixed(1)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {member.leader.used < 6 && (
        <p className="kc-bs-card-note">{t`缺的项不进分，权重在有值的 ${member.leader.used} 项之间重新分配。`}</p>
      )}
    </div>
  )
}
