// SPDX-License-Identifier: AGPL-3.0-only
import { EmphasisProvider, GaugeBar, SymbolMark, type GaugeSegment } from '@katana-ui/react'
import { EmptyState } from '@katana-ui/react/blocks'
import { LimitStatus, StreakBadge } from '@katana-ui/react/cn'
import { ChangeText } from '@katana-ui/react/quant'
import { cnBoardSummary, type CnBoardMember, type CnBoardSummary } from '@katanaview/market/cn-board-members'
import type { CnMemberBoardKind } from '@katanaview/market/wire/cn/history'
import { useLingui } from '@lingui/react/macro'
import { ReasonText } from '../../ui/ReasonText'
import type { FetchRegistry } from '../fetching'
import type { SymbolRowActions } from '../functions'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import { TableLoading } from '../views/TableLoading'
import { cnLabelsFor } from './cn-labels'
import { DataTable } from './DataTable'
import '../../styles/board-members.css'

// 「板块成分」件的画法（#2692，TSP D08 / L17、复盘吧 Z22）：顶上一条读数，一眼看出是哪个板块、强不强、谁是龙头；下面成分表占满余下的高、在表里滚。
// 信息层级参照 tick-stock-panel（MIT，@2fcd397，2026-12-22 读）概念页的板块详情（先板块统计，再成分列表），版式与代码自己做。
// 读数由市场包的 cnBoardSummary 从表里这些行算，跟表里看到的对得上。
// 四种没有成分的情形各写各的话：还没选板块（这里写），归属还没取到、上游没有这个板块、行情没取到（服务写原因）。

type Member = CnBoardMember & { name: string; row: TableRow }

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const num = (value: unknown) => (typeof value === 'number' ? value : null)
const memberOf = (row: TableRow): Member => ({
  symbol: text(row.symbol),
  name: text(row.name) || text(row.symbol),
  changePercent: num(row.changePercent),
  amount: num(row.amount),
  limitUp: typeof row.limitUp === 'boolean' ? row.limitUp : null,
  streak: num(row.streak),
  suspended: row.suspended === true,
  row,
})

/** 封住了但不知道几板：连板列写「封板」（KatanaUI 的涨停状态）。 */
const SEALED = 'sealed'
/** 名称列最宽多少：超长简称省略，窄格（约 330px）才放得下涨跌幅、连板与成交额。 */
const NAME_WIDTH = 132
/** 表的行：连板列与名称后面的小标由几列合出来。 */
const shownRow = ({ row, limitUp, streak, suspended }: Member): TableRow => ({
  ...row,
  // 没封住的连板留空（格子写淡的「—」），只有在板上的才出徽标。
  boards: limitUp && streak === null ? SEALED : streak === 0 ? null : streak,
  tag: suspended ? 'suspended' : row.leader === true ? 'leader' : '',
})

export type BoardMembersViewProps = {
  /** 联动组里的板块；没选是空串。 */
  sector: string
  /** 成分表；还在取是 null。 */
  data: TableData | null
  /** 实际来源（DatasetTable.source.provider）。 */
  provider: string | null
  fetching?: FetchRegistry
  onRetry?: () => void
  onPick: (symbol: string) => void
  actions?: SymbolRowActions
}

export function BoardMembersView({
  sector,
  data,
  provider,
  fetching,
  onRetry,
  onPick,
  actions,
}: BoardMembersViewProps) {
  const { t } = useLingui()
  if (!sector)
    return (
      <div className="kc-bm is-empty" data-testid="board-members">
        <EmptyState
          title={t`还没选板块`}
        >{t`在「热门板块」或概念、行业云图里点一个，这里列出它的票和龙头。`}</EmptyState>
      </div>
    )
  // 列的次序就是宽格的次序；窄格先留名称与涨跌幅，再按 pin 留连板与成交额，别的照次序从后往前收。
  const columns: TableColumn[] = [
    {
      key: 'name',
      label: t`名称`,
      item: 'symbol',
      tagKey: 'tag',
      map: { leader: t`龙头`, suspended: t`停牌` },
      maxWidth: NAME_WIDTH,
    },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
    { key: 'boards', label: t`连板`, item: 'streak', pin: true },
    { key: 'last', label: t`最新`, format: 'number', digits: 2, signed: false },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false, pin: true },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
    { key: 'volumeRatio', label: t`量比`, format: 'number', digits: 2, signed: false, hideEmpty: true },
    { key: 'floatMarketCap', label: t`流通市值`, format: 'cnAmount', signed: false },
    { key: 'symbol', label: t`涨跌停`, item: 'board', nameKey: 'name' },
  ]
  const members = (data?.rows ?? []).map(memberOf)
  const first = data?.rows[0]
  return (
    <div className="kc-bm" data-testid="board-members">
      <Readout
        name={text(first?.boardName) || sector}
        kind={text(first?.boardKind) as CnMemberBoardKind | ''}
        date={text(first?.membershipDate)}
        provider={provider}
        summary={members.length > 0 ? cnBoardSummary(members) : null}
        onPick={onPick}
      />
      {data?.reason ? (
        <p className="kc-bm-reason" role="status">
          <ReasonText reason={data.reason} />
        </p>
      ) : (
        <TableLoading pending={data === null} columns={columns} fetching={fetching} onRetry={onRetry}>
          <DataTable
            columns={columns}
            sections={[{ key: 'all', rows: members.map(shownRow) }]}
            stale={data?.stale}
            incomplete={data?.incomplete}
            empty={t`这个板块没有成分`}
            exchangeZone={data?.exchangeZone}
            cn
            fill
            onRow={(row) => onPick(text(row.symbol))}
            rowLabel={(row) => text(row.name)}
            symbolOf={(row) => text(row.symbol) || undefined}
            actions={actions}
          />
        </TableLoading>
      )}
    </div>
  )
}

/** 顶上一条读数：板块与平均涨幅、涨跌家数与涨停、龙头。成分还没到时只写板块名。 */
function Readout({
  name,
  kind,
  date,
  provider,
  summary,
  onPick,
}: {
  name: string
  kind: CnMemberBoardKind | ''
  date: string
  provider: string | null
  summary: CnBoardSummary<Member> | null
  onPick: (symbol: string) => void
}) {
  const { t } = useLingui()
  const kinds: Record<CnMemberBoardKind, string> = { concept: t`概念`, industry: t`行业`, region: t`地域` }
  const count = summary?.count
  const origin = [
    kind && kinds[kind],
    count !== undefined && t`${count} 只`,
    provider === 'sina' && t`新浪`,
    date && t`归属 ${date.slice(5)}`,
  ].filter(Boolean)
  return (
    <header className="kc-bm-head">
      <div className="kc-bm-board">
        <h3 className="kc-bm-name" title={name}>
          {name}
        </h3>
        {origin.length > 0 && <p className="kc-bm-origin">{origin.join(' · ')}</p>}
      </div>
      {summary && (
        <>
          <div className="kc-bm-average">
            {summary.averageChange === null ? <b>—</b> : <ChangeText value={summary.averageChange * 100} />}
            <span className="kc-bm-label">{t`平均涨跌`}</span>
          </div>
          <Breadth summary={summary} />
          <Leader summary={summary} onPick={onPick} />
        </>
      )}
    </header>
  )
}

function Breadth({ summary }: { summary: CnBoardSummary<Member> }) {
  const { t } = useLingui()
  const { rising, flat, falling, suspended, unquoted, limitUp } = summary
  // 停牌与没有行情的只写家数，不占轨道（value 是 0）：轨道是有涨跌幅的票怎么分。
  const segments: GaugeSegment[] = [
    { value: rising, tone: 'up', label: t`涨 ${rising}` },
    { value: flat, tone: 'muted', label: t`平 ${flat}` },
    { value: falling, tone: 'down', label: t`跌 ${falling}` },
    ...(suspended > 0 ? [{ value: 0, tone: 'muted' as const, label: t`停牌 ${suspended}` }] : []),
    ...(unquoted > 0 ? [{ value: 0, tone: 'muted' as const, label: t`没有行情 ${unquoted}` }] : []),
  ]
  // 看板的次要格是 compact 分量，GaugeBar 在那一档不画轨道与图例，家数就没了：这里固定用 standard。
  return (
    <EmphasisProvider value="standard">
      <GaugeBar
        label={t`涨停`}
        value={limitUp ?? '—'}
        segments={segments}
        classes={{ root: 'kc-bm-breadth', head: 'kc-bm-breadth-head', value: limitUp ? 'is-up' : 'is-muted' }}
      />
    </EmphasisProvider>
  )
}

function Leader({ summary, onPick }: { summary: CnBoardSummary<Member>; onPick: (symbol: string) => void }) {
  const { t, i18n } = useLingui()
  const leader = summary.leader
  if (!leader)
    return (
      <div className="kc-bm-leader">
        <span className="kc-bm-label">{t`龙头`}</span>
        <span className="kc-bm-none">{t`没有上涨的票，不标龙头`}</span>
      </div>
    )
  const { member, by } = leader
  const labels = cnLabelsFor(i18n.locale)
  // 赢在哪一项，写成直接读得懂的短语；窄格放不下时只留「龙头」，悬停写全（kc-bm-why，board-members.css）。
  const why = {
    only: t`只有它在涨`,
    streak: member.streak === 1 || member.streak === null ? t`只有它封板` : t`连板最高`,
    limitUp: t`连板相同，比封板`,
    changePercent: member.limitUp ? t`连板相同，比涨幅` : t`涨幅最大`,
    amount: t`连板、涨幅都相同，比成交额`,
    symbol: t`全都相同，按代码`,
  }[by]
  const lead = t`龙头`
  const [code, venue] = member.symbol.split('.')
  return (
    <div className="kc-bm-leader">
      <span className="kc-bm-label" title={`${lead} · ${why}`}>
        {lead}
        <span className="kc-bm-why"> · {why}</span>
      </span>
      <button type="button" className="kc-bm-leader-stock" onClick={() => onPick(member.symbol)}>
        <span aria-hidden="true" className="kc-an-symbol-mark">
          <SymbolMark symbol={code} venue={venue} name={member.name} size="sm" />
        </span>
        <span className="kc-bm-leader-name" title={member.name}>
          {member.name}
        </span>
        {member.limitUp &&
          (member.streak === null ? (
            <LimitStatus status="sealed" labels={labels.limitStatus} />
          ) : (
            <StreakBadge streak={member.streak} labels={labels.streak} />
          ))}
        <ChangeText value={(member.changePercent ?? 0) * 100} />
      </button>
    </div>
  )
}
