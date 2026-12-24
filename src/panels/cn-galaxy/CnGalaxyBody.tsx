// SPDX-License-Identifier: AGPL-3.0-only
import { SymbolGalaxy, type GalaxyNode } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { cnAmountText } from '../../analysis/format'
import '../../styles/cn-galaxy.css'
import { formatDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Segmented } from '../../ui/Segmented'
import { downloadText } from '../kit/download'
import { PanelState } from '../kit/PanelState'
import { useCnSnapshot } from '../kit/table/use-cn-columns'
import type { PanelContext } from '../kit/types'
import {
  breadthOf,
  capQuintiles,
  groupKeyOf,
  groupStats,
  mostLimits,
  sizeOf,
  stocksOf,
  strongestWeakest,
  topByAmount,
  GROUPINGS,
  SIZE_METRICS,
  type Breadth,
  type GalaxyStock,
  type GroupingId,
  type GroupStat,
  type SizeMetric,
} from './cn-galaxy-model'
import { GalaxyVeil } from './GalaxyVeil'

// 全市场星系（#3129）主体。功能参照 Arc Pro「Customer galaxy」（uiarc.dev/components/blocks/customer-galaxy，2026-12-24 读，只看页面）：
// 图上方是读数（全市场的，悬停或聚焦一团时换成这一团的）；中间是 KatanaUI 的 SymbolGalaxy（换分组、换口径时同一批点飞过去）；
// 悬停或键盘聚焦一团时别的团压暗（GalaxyVeil）；图下直接给答案：最强 / 最弱三团、成交额前五，点团聚焦、点股票联动同组面板。
// 数据只走 cn.snapshot；取不到写原因，不画样本（决策记录 0005、0009）。

const MINUS = '\u2212'

/** 涨跌幅（百分数）写成 +1.23% / −1.23%；没有写「—」。 */
function percentText(value: number | null): string {
  if (value === null) return '—'
  const body = `${Math.abs(value).toFixed(2)}%`
  return value > 0 ? `+${body}` : value < 0 ? `${MINUS}${body}` : body
}

const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

const isGrouping = (value: unknown): value is GroupingId => GROUPINGS.includes(value as GroupingId)
const isMetric = (value: unknown): value is SizeMetric => SIZE_METRICS.includes(value as SizeMetric)

export function CnGalaxyBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const snapshot = useCnSnapshot(true)
  if (snapshot.status === 'unavailable')
    return (
      <PanelState tag={t`未连接`} title={t`取不到全市场快照`}>
        <p>{snapshot.reason}</p>
        <p>{t`全市场星系只画本机服务给的 A 股快照，不放样本数据。`}</p>
      </PanelState>
    )
  if (snapshot.status !== 'ready') return <PanelState tag={t`加载中`} title={t`正在取全市场快照`} />
  return <Galaxy ctx={ctx} rows={snapshot.rows} asOf={snapshot.asOf} />
}

function Galaxy({ ctx, rows, asOf }: { ctx: PanelContext; rows: readonly Record<string, unknown>[]; asOf: number }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const grouping: GroupingId = isGrouping(ctx.settings.grouping) ? ctx.settings.grouping : 'exchange'
  const metric: SizeMetric = isMetric(ctx.settings.size) ? ctx.settings.size : 'cap'
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const frame = useRef(0)

  const groupNames: Record<GroupingId, Record<string, string>> = {
    exchange: { shMain: t`沪主板`, szMain: t`深主板`, chinext: t`创业板`, star: t`科创板`, bse: t`北交所` },
    band: {
      limitUp: t`涨停`,
      bigUp: t`大涨`,
      smallUp: t`小涨`,
      flat: t`平盘`,
      smallDown: t`小跌`,
      bigDown: t`大跌`,
      limitDown: t`跌停`,
    },
    cap: { q5: t`市值前 20%`, q4: t`市值 20–40%`, q3: t`市值 40–60%`, q2: t`市值 60–80%`, q1: t`市值后 20%` },
  }
  /** 归不了团的票（没有涨跌幅、没有市值、认不出板块）也要有团名：件把缺团名的点归进名字是空串的一团。 */
  const missing: Record<GroupingId, string> = { exchange: t`其他`, band: t`没有涨跌幅`, cap: t`没有市值` }
  const groupingLabels: Record<GroupingId, string> = { exchange: t`交易所板块`, band: t`涨跌档`, cap: t`市值五分位` }
  const metricLabels: Record<SizeMetric, string> = { cap: t`总市值`, amount: t`成交额` }

  const stocks = useMemo(() => stocksOf(rows, asOf), [rows, asOf])
  const quintiles = useMemo(() => capQuintiles(stocks), [stocks])
  const floatCaps = useMemo(() => stocks.filter((stock) => stock.capIsFloat).length, [stocks])
  const byRef = useMemo(() => new Map(stocks.map((stock) => [stock.ref, stock])), [stocks])
  const nameOf = (id: GroupingId, key: string | null) => (key === null ? missing[id] : (groupNames[id][key] ?? key))
  // 团名（件的团 key）按界面语言写；换语言重算。
  const nodes: GalaxyNode[] = useMemo(
    () =>
      stocks.map((stock) => ({
        id: stock.ref,
        label: stock.name,
        size: sizeOf(stock, metric),
        change: stock.change === null ? null : stock.change / 100,
        groups: Object.fromEntries(GROUPINGS.map((id) => [id, nameOf(id, groupKeyOf(stock, id, quintiles))])),
      })),
    // nameOf 读的是 t 翻出来的字，t 换了（换语言）就重算。
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- nameOf 每次渲染新建，依赖 t 即可
    [stocks, metric, quintiles, t],
  )
  const stats = useMemo(() => groupStats(stocks, grouping, quintiles), [stocks, grouping, quintiles])
  const statByName = useMemo(
    () => new Map(stats.map((stat) => [nameOf(grouping, stat.key), stat])),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 同上
    [stats, grouping, t],
  )
  const market = useMemo(() => breadthOf(stocks), [stocks])
  const answers = useMemo(() => strongestWeakest(stats), [stats])
  // 「涨跌档」分组下按中位涨跌排团是同义反复（最强永远是涨停 / 大涨 / 小涨），图下改问图上看不出来的：涨停、跌停集中在哪个交易所板块。
  const boards = useMemo(() => groupStats(stocks, 'exchange', quintiles), [stocks, quintiles])
  const leaders = useMemo(() => topByAmount(stocks), [stocks])

  // 键盘聚焦优先于悬停：Tab 到一团时鼠标还停在别处，读数与压暗跟键盘走。
  const active = focused ?? hovered
  const activeStat = active === null ? undefined : statByName.get(active)

  // 团名后面接这一团的中位涨跌幅（Arc 的团名下写合计，2026-12-24 读）：件的团名是它自己画的 span，没有副标题的插槽，
  // 这里把字放进 span 的 CSS 变量，由 cn-galaxy.css 的 ::after 画出来（件重画 span 时 React 只动 left / top，变量留着）。
  // 件给团名排位时只量了团名本身，接上去的字可能压到邻团的圈或团名；团名挪完（过渡结束）再排一次（见下面的 fit）。该搬回 KatanaUI。
  useLayoutEffect(() => {
    if (!host) return
    const spans = [...host.querySelectorAll<HTMLElement>('.k-galaxy-name')]
    for (const span of spans) {
      const stat = statByName.get(span.dataset.groupName ?? '')
      if (stat) {
        span.style.setProperty('--kc-cng-sub', JSON.stringify(percentText(stat.median)))
        span.dataset.kcTone = tone(stat.median) ?? 'flat'
      } else span.style.removeProperty('--kc-cng-sub')
    }
    // 团名避让：件给每个团名挑了位置，小团挤在一起时（涨跌档下的涨停、跌停、平盘）还是会互相压。按团里的只数从多到少排，
    // 先放大团的团名；放不下先去掉接上去的中位涨跌幅，还放不下就藏起这个团名（data-kc-hidden），悬停或聚焦那一团时再显示（data-kc-active 盖过它）。
    const fit = () => {
      const rings = [...host.querySelectorAll<SVGGElement>('.k-galaxy-group')].map((group) => ({
        key: group.dataset.group,
        box: group.querySelector('.k-galaxy-ring')!.getBoundingClientRect(),
      }))
      const overlaps = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
      const hitsRing = (span: HTMLElement, box: DOMRect) =>
        rings.some(({ key, box: ring }) => {
          if (key === span.dataset.groupName || ring.width <= 0) return false
          const r = ring.width / 2
          const cx = ring.left + r
          const cy = ring.top + r
          const nx = Math.min(Math.max(cx, box.left), box.right)
          const ny = Math.min(Math.max(cy, box.top), box.bottom)
          return Math.hypot(nx - cx, ny - cy) < r
        })
      for (const span of spans) {
        delete span.dataset.kcCrowded
        delete span.dataset.kcHidden
      }
      const size = (span: HTMLElement) => statByName.get(span.dataset.groupName ?? '')?.count ?? 0
      const placed: DOMRect[] = []
      for (const span of [...spans].sort((a, b) => size(b) - size(a))) {
        let box = span.getBoundingClientRect()
        const blocked = () => placed.some((other) => overlaps(box, other)) || hitsRing(span, box)
        if (blocked()) {
          span.dataset.kcCrowded = ''
          box = span.getBoundingClientRect()
        }
        if (placed.some((other) => overlaps(box, other))) span.dataset.kcHidden = ''
        else placed.push(box)
      }
    }
    fit()
    host.addEventListener('transitionend', fit)
    return () => host.removeEventListener('transitionend', fit)
  })

  /** 鼠标在哪一团的圈里：团圈是件画的 SVG 圆，按屏幕上的外接框算圆心与半径（团不过七个，逐个比）。 */
  const onPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const { clientX, clientY } = event
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        let hit: string | null = null
        for (const group of host?.querySelectorAll<SVGGElement>('.k-galaxy-group') ?? []) {
          const box = group.querySelector('.k-galaxy-ring')?.getBoundingClientRect()
          if (!box || box.width <= 0) continue
          const r = box.width / 2
          if (Math.hypot(clientX - box.left - r, clientY - box.top - r) <= r) hit = group.dataset.group ?? null
        }
        setHovered(hit)
      })
    },
    [host],
  )

  // 涨跌档下点「涨停最多的板块」：先换到交易所板块，等那一团的圈画出来（提交之后）再聚焦。
  const pendingFocus = useRef<string | null>(null)
  useEffect(() => {
    const name = pendingFocus.current
    if (name === null || grouping !== 'exchange') return
    pendingFocus.current = null
    host?.querySelector<SVGGElement>(`.k-galaxy-group[data-group="${CSS.escape(name)}"]`)?.focus()
  }, [grouping, host])
  const focusGroup = (name: string) =>
    host?.querySelector<SVGGElement>(`.k-galaxy-group[data-group="${CSS.escape(name)}"]`)?.focus()
  const pick = (ref: string) => ctx.dispatch({ type: 'symbol', symbol: ref })

  const sizeText = (stock: GalaxyStock) =>
    metric === 'cap'
      ? stock.cap === null
        ? '—'
        : cnAmountText(stock.cap)
      : stock.amount === null
        ? '—'
        : cnAmountText(stock.amount)
  const describe = (node: GalaxyNode) => {
    const stock = byRef.get(node.id)
    if (!stock) return node.label
    const code = stock.ref.split('.')[0]
    return t`${stock.name} ${code}：涨跌 ${percentText(stock.change)}，成交额 ${stock.amount === null ? '—' : cnAmountText(stock.amount)}，市值 ${stock.cap === null ? '—' : cnAmountText(stock.cap)}`
  }

  const exportCsv = () => {
    const head = [t`代码`, t`名称`, groupingLabels[grouping], t`涨跌幅（%）`, t`成交额（元）`, t`市值（元）`]
    const lines = stocks.map((stock) =>
      [
        stock.ref,
        stock.name,
        nameOf(grouping, groupKeyOf(stock, grouping, quintiles)),
        stock.change ?? '',
        stock.amount ?? '',
        stock.cap ?? '',
      ]
        .map((cell) => `"${String(cell).replaceAll('"', '""')}"`)
        .join(','),
    )
    downloadText([head.join(','), ...lines].join('\n'), `cn-galaxy-${grouping}.csv`)
  }

  /** 按中位涨跌排的一团（交易所板块、市值五分位下）：点了聚焦图上那一团。 */
  const strengthRow = (stat: GroupStat): AnswerRow => {
    const name = nameOf(grouping, stat.key)
    return {
      key: stat.key,
      name,
      value: percentText(stat.median),
      tone: tone(stat.median),
      meta: t`涨停 ${stat.limitUp}`,
      label: t`聚焦${name}：中位涨跌 ${percentText(stat.median)}，涨停 ${stat.limitUp} 只，共 ${stat.count} 只`,
      pressed: active === name,
      onClick: () => focusGroup(name),
    }
  }
  /** 涨跌档下的一个交易所板块：涨（跌）停几家、占这个板块的几成；点了换到交易所板块分组并聚焦它。 */
  const boardRow = (stat: GroupStat, side: 'up' | 'down'): AnswerRow => {
    const name = nameOf('exchange', stat.key)
    const hits = side === 'up' ? stat.limitUp : stat.limitDown
    const share = `${((hits / stat.count) * 100).toFixed(1)}%`
    return {
      key: stat.key,
      name,
      value: t`${hits} 家`,
      tone: side,
      meta: t`占 ${share}`,
      label:
        side === 'up'
          ? t`${name}涨停 ${hits} 家，占这个板块的 ${share}；换到交易所板块并聚焦它`
          : t`${name}跌停 ${hits} 家，占这个板块的 ${share}；换到交易所板块并聚焦它`,
      pressed: false,
      onClick: () => {
        pendingFocus.current = name
        ctx.dispatch({ type: 'set', key: 'grouping', value: 'exchange' })
      },
    }
  }

  return (
    <div className="kc-cng" role="region" aria-label={t`全市场星系`}>
      <Readout
        scope={active === null || !activeStat ? t`全市场` : active}
        breadth={activeStat ?? market}
        asOf={t`快照 ${formatDayMinute(asOf, zone)}`}
        focused={activeStat !== undefined}
      />
      <div className="kc-cng-main">
        <div
          className="kc-cng-chart"
          ref={setHost}
          onPointerMove={onPointerMove}
          onPointerLeave={() => {
            cancelAnimationFrame(frame.current)
            setHovered(null)
          }}
          onFocus={(event) => {
            const group = (event.target as Element).closest<SVGGElement>('.k-galaxy-group')
            setFocused(group?.dataset.group ?? null)
          }}
          onBlur={() => setFocused(null)}
        >
          <SymbolGalaxy
            nodes={nodes}
            groupings={GROUPINGS.map((id) => ({ id, label: groupingLabels[id] }))}
            groupBy={grouping}
            onGroupByChange={(value) => {
              setHovered(null)
              ctx.dispatch({ type: 'set', key: 'grouping', value })
            }}
            label={t`全市场星系：按${groupingLabels[grouping]}分组，圆的大小是${metricLabels[metric]}`}
            groupingLabel={t`分组方式`}
            describe={describe}
            groupText={(group, count) => {
              const stat = statByName.get(group)
              return stat
                ? t`${group}，${count} 只，中位涨跌 ${percentText(stat.median)}，涨停 ${stat.limitUp} 只`
                : t`${group}，${count} 只`
            }}
            legendText={(step) => [t`领跌 20%`, t`跌`, t`平`, t`涨`, t`领涨 20%`][step + 2] ?? ''}
            tooltip={(node) => {
              const stock = byRef.get(node.id)
              return {
                title: `${node.label} ${node.id.split('.')[0]}`,
                rows: [
                  {
                    key: 'change',
                    label: t`涨跌`,
                    value: <span data-tone={tone(stock?.change ?? null)}>{percentText(stock?.change ?? null)}</span>,
                  },
                  {
                    key: 'size',
                    label: metric === 'cap' && stock?.capIsFloat ? t`流通市值` : metricLabels[metric],
                    value: stock ? sizeText(stock) : '—',
                  },
                  { key: 'group', label: groupingLabels[grouping], value: node.groups[grouping] ?? '' },
                ],
              }
            }}
            onSelect={(node) => pick(node.id)}
            selectedId={ctx.instance.symbol}
            idle={t`悬停一团看这一团的读数，点一只联动；Tab 在团间走，方向键在团内走`}
            actionLabels={{ group: t`图表操作`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
            tableLabel={t`全市场品种表`}
            tableHead={[t`名称`, t`分组`, t`详情`]}
            onExport={exportCsv}
            source={
              metric === 'cap' && floatCaps > 0
                ? t`来源：全市场快照 cn.snapshot · ${formatDayMinute(asOf, zone)} · ${floatCaps} 只没有总市值，用流通市值`
                : t`来源：全市场快照 cn.snapshot · ${formatDayMinute(asOf, zone)}`
            }
          />
          {/* 大小口径跟件的分组开关排在同一行（件没有给这一行留插槽，叠在它右边、图右上三个按钮的左边）。 */}
          <div className="kc-cng-size">
            <span>{t`大小`}</span>
            <Segmented
              size="sm"
              label={t`圆的大小`}
              value={metric}
              options={SIZE_METRICS.map((id) => [id, metricLabels[id]] as const)}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'size', value })}
            />
          </div>
          <GalaxyVeil host={host} group={activeStat ? active : null} />
        </div>
        <Answers
          sections={
            grouping === 'band'
              ? [
                  {
                    title: t`涨停最多的板块`,
                    empty: t`今天没有涨停`,
                    rows: mostLimits(boards, 'up').map((stat) => boardRow(stat, 'up')),
                  },
                  {
                    title: t`跌停最多的板块`,
                    empty: t`今天没有跌停`,
                    rows: mostLimits(boards, 'down').map((stat) => boardRow(stat, 'down')),
                  },
                ]
              : [
                  { title: t`最强三团`, empty: '—', rows: answers.strongest.map(strengthRow) },
                  { title: t`最弱三团`, empty: '—', rows: answers.weakest.map(strengthRow) },
                ]
          }
          leaders={leaders}
          selected={ctx.instance.symbol}
          onStock={pick}
        />
      </div>
    </div>
  )
}

/** 图上方的读数（六条之一）：这一片（全市场或悬停的一团）的家数、涨跌停、中位涨跌幅，右边是快照时刻。 */
function Readout({
  scope,
  breadth,
  asOf,
  focused,
}: {
  scope: string
  breadth: Breadth
  asOf: string
  focused: boolean
}) {
  const { t } = useLingui()
  return (
    <div className="kc-cng-readout" role="status" aria-live="polite" data-focused={focused || undefined}>
      <span className="kc-cng-scope">
        <strong>{scope}</strong> <small>{t`${breadth.count} 只`}</small>
      </span>
      <dl className="kc-cng-stats">
        <div>
          <dt>{t`上涨`}</dt>
          <dd data-tone="up">{breadth.up}</dd>
        </div>
        <div>
          <dt>{t`平`}</dt>
          <dd>{breadth.flat}</dd>
        </div>
        <div>
          <dt>{t`下跌`}</dt>
          <dd data-tone="down">{breadth.down}</dd>
        </div>
        <div>
          <dt>{t`涨停`}</dt>
          <dd data-tone="up">{breadth.limitUp}</dd>
        </div>
        <div>
          <dt>{t`跌停`}</dt>
          <dd data-tone="down">{breadth.limitDown}</dd>
        </div>
        <div>
          <dt>{t`中位涨跌`}</dt>
          <dd data-tone={tone(breadth.median)}>{percentText(breadth.median)}</dd>
        </div>
        <div>
          <dt>{t`成交额`}</dt>
          <dd>{cnAmountText(breadth.amount)}</dd>
        </div>
      </dl>
      <span className="kc-cng-asof">{asOf}</span>
    </div>
  )
}

/** 图下答案里的一行团。 */
type AnswerRow = {
  key: string
  name: string
  value: string
  tone: 'up' | 'down' | undefined
  meta: string
  label: string
  pressed: boolean
  onClick: () => void
}

/**
 * 图下的答案（六条之六）：两列团（按分组给：交易所板块、市值五分位下是最强 / 最弱三团；涨跌档下是涨停 / 跌停最多的交易所板块），
 * 加成交额前五（点了联动）。
 */
function Answers({
  sections,
  leaders,
  selected,
  onStock,
}: {
  sections: readonly { title: string; empty: string; rows: readonly AnswerRow[] }[]
  leaders: readonly GalaxyStock[]
  selected: string | null
  onStock: (ref: string) => void
}) {
  const { t } = useLingui()
  return (
    <div className="kc-cng-answers">
      {sections.map((section) => (
        <section key={section.title} className="kc-cng-answer" aria-label={section.title}>
          <h3>{section.title}</h3>
          {section.rows.length === 0 ? (
            <p className="kc-cng-empty">{section.empty}</p>
          ) : (
            <ol>
              {section.rows.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    className="kc-cng-row"
                    aria-pressed={row.pressed}
                    aria-label={row.label}
                    onClick={row.onClick}
                  >
                    <span className="kc-cng-row-name">{row.name}</span>
                    <span className="kc-cng-row-value" data-tone={row.tone}>
                      {row.value}
                    </span>
                    <span className="kc-cng-row-meta">{row.meta}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
      <section className="kc-cng-answer" aria-label={t`成交额前五`}>
        <h3>{t`成交额前五`}</h3>
        <ol>
          {leaders.map((stock) => (
            <li key={stock.ref}>
              <button
                type="button"
                className="kc-cng-row"
                aria-pressed={selected === stock.ref}
                aria-label={t`联动 ${stock.name}：成交额 ${stock.amount === null ? '—' : cnAmountText(stock.amount)}，涨跌 ${percentText(stock.change)}`}
                onClick={() => onStock(stock.ref)}
              >
                <span className="kc-cng-row-name">{stock.name}</span>
                <span className="kc-cng-row-value" data-tone={tone(stock.change)}>
                  {percentText(stock.change)}
                </span>
                <span className="kc-cng-row-meta">{stock.amount === null ? '—' : cnAmountText(stock.amount)}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}
