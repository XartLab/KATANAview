// SPDX-License-Identifier: AGPL-3.0-only
import {
  clipText,
  deskAxisPosition,
  limitThemeCards,
  limitWaterfall,
  matchesDesk,
  OTHER_THEME,
  themeColors,
  type DeskStock,
  type LimitThemeCard,
  type ThemeSort,
  type WaterfallBar,
} from '../limit-desk-data'
import { SearchField, Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { use, useCallback, useMemo, useState, type ButtonHTMLAttributes, type CSSProperties } from 'react'
import { UpDownContext } from './board-cell'
import { createPortal } from 'react-dom'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { StaleNote } from '../../ui/StaleNote'
import { Segmented } from '../../ui/Segmented'
import { cnAmountText, type Stale } from '../format'
import { axisTicks, DENSITY, densityOf, headWidth, themeColor, type Density } from '../limit-desk-model'
import '../../styles/limit-desk.css'

// 题材涨停件（#2739，复盘吧 Z90「题材涨停」）：上面一排题材卡（家数、最高板、首板、炸板、一句催化、成员带几板），下面涨停瀑布图
// （横轴 09:25–15:00、午休折叠，每只涨停票一根条从首封画到收盘，开过板的那段断续、炸板的在首封处断开，同题材同色）。搜索与点卡选题材同时筛卡与瀑布。
// 口径与排序在市场包 cn-limit-desk.ts；这里只画。手写 HTML 条：仓库与 KatanaUI 都没有「交易时段折叠的时间线条带图」（应搬到 KatanaUI，见 PR 正文）。
// 行情类的面不加装饰动效：悬停高亮是即时的（AGENTS.md 界面技能表的取舍）。

export type LimitDeskProps = {
  stocks: readonly DeskStock[]
  /** 数据时点：盘中与回放时条画到这里；收盘后条画到 15:00。 */
  asOf: number | null
  reason?: string | Problem | null
  /** 刷新失败、留着上一次的行（决策记录 0037）：顶上写「停在 14:32 · 原因」。 */
  stale?: Stale | null
  sort: ThemeSort
  onSort?: (sort: ThemeSort) => void
  query: string
  onQuery?: (query: string) => void
  /** 交易所时区的钟点「09:31」。 */
  clock: (time: number) => string
  onPick?: (symbol: string) => void
}

/** 量一个元素的宽：回调 ref（元素晚出现、换掉时也接得上；空态时还没有这个元素）。 */
function useWidth<T extends HTMLElement>() {
  const [width, setWidth] = useState(0)
  const ref = useCallback((node: T | null) => {
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth((old) => (Math.abs(old - entry.contentRect.width) < 0.5 ? old : entry.contentRect.width))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** 小卡约 280 × 220px（.kc-an-hovercard 宽 280，六行加原因两行估的高），下面放不下就翻到上面。 */
const HOVER_HEIGHT = 220
type Hover = { stock: DeskStock; left: number; top: number; above: boolean }
/**
 * 一只票的按钮上出小卡、收小卡的事件；atPointer 为真时小卡靠着指针，否则靠着按钮左边。
 * 用 over / out，不用 onPointerEnter / onPointerLeave：筛选换掉指针下的行时，浏览器只给新行派 pointerover，
 * 被移除的旧行没有 pointerout，React 要靠那个 pointerout 才算进入，新行就收不到 onPointerEnter（#3667）。
 */
type HoverProps = (
  stock: DeskStock,
  atPointer?: boolean,
) => Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onPointerOver' | 'onPointerOut' | 'onFocus' | 'onBlur'>

export function LimitDeskView(props: LimitDeskProps) {
  const { t } = useLingui()
  const [picked, setPicked] = useState<string | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const [chartRef, chartWidth] = useWidth<HTMLDivElement>()
  const colors = useMemo(() => themeColors(props.stocks), [props.stocks])
  const matched = useMemo(
    () => props.stocks.filter((stock) => matchesDesk(stock, props.query)),
    [props.stocks, props.query],
  )
  // 指着的那只被筛掉了：它的行已经不在页面上，浏览器不会再报指针离开，小卡在这里收。
  if (hover && !matched.some((stock) => stock.symbol === hover.stock.symbol)) setHover(null)
  const cards = useMemo(() => limitThemeCards(matched, props.sort), [matched, props.sort])
  // 选中的题材在筛出来的卡里没有了（搜索换了），就当没选。
  const theme = picked !== null && cards.some((card) => card.theme === picked) ? picked : null
  const shown = useMemo(
    () => (theme === null ? matched : matched.filter((stock) => stock.theme === theme)),
    [matched, theme],
  )
  const { bars, untimed } = useMemo(() => limitWaterfall(shown, props.asOf), [shown, props.asOf])
  const density: Density = densityOf(chartWidth)
  const size = DENSITY[density]
  const themeName = (key: string) => (key === OTHER_THEME ? t`其他` : key)
  const sealed = props.stocks.filter((stock) => stock.status === 'sealed').length
  const broken = props.stocks.length - sealed
  const filtering = props.query.trim() !== '' || theme !== null
  const day = props.stocks.find((stock) => stock.firstSealedAt !== null)?.firstSealedAt ?? props.asOf
  const now = props.asOf === null ? null : deskAxisPosition(props.asOf)
  const showNow = now !== null && now > 0 && now < 1

  /** 小卡出在这一行下面；x 给了（指针进来的位置）就靠着指针，不给（键盘焦点）靠着这一行的左边。 */
  const place = (stock: DeskStock, element: HTMLElement, x?: number): Hover => {
    const box = element.getBoundingClientRect()
    const above = box.bottom + 4 + HOVER_HEIGHT > window.innerHeight
    return { stock, left: x ?? box.left, top: above ? box.top - 4 : box.bottom + 4, above }
  }
  const leave = () => setHover(null)
  const hoverProps: HoverProps = (stock, atPointer) => ({
    onPointerOver: (event) => {
      const next = place(stock, event.currentTarget, atPointer ? event.clientX : undefined)
      // 在同一行里移过几段条也会再来：小卡留在进来的位置，不跟着跳。
      setHover((old) => (old?.stock.symbol === stock.symbol ? old : next))
    },
    onPointerOut: (event) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) leave()
    },
    onFocus: (event) => setHover(place(stock, event.currentTarget)),
    onBlur: leave,
  })

  if (props.stocks.length === 0)
    return (
      <div className="kc-ld kc-ld-empty" data-slot="limit-desk">
        {props.reason ? <ReasonText reason={props.reason} /> : t`此刻还没有涨停`}
      </div>
    )

  const sortOptions: [ThemeSort, string][] = [
    ['count', t`家数`],
    ['streak', t`连板`],
    ['time', t`时间`],
  ]

  return (
    <div className="kc-ld" data-slot="limit-desk" data-density={density}>
      <div className="kc-ld-bar">
        <SearchField
          size="sm"
          className="kc-ld-search w-auto"
          value={props.query}
          label={t`搜涨停`}
          placeholder={t`搜股票、代码、题材、原因`}
          labels={{ clear: t`清空搜索` }}
          onValueChange={(value) => props.onQuery?.(value)}
        />
        <Segmented
          size="sm"
          label={t`题材排序`}
          value={props.sort}
          options={sortOptions}
          onValue={(value) => props.onSort?.(value as ThemeSort)}
        />
        <span className="kc-ld-spacer" />
        <span className="kc-ld-count" data-slot="limit-desk-count">
          {filtering ? t`筛出 ${shown.length} / ${props.stocks.length}` : t`涨停 ${sealed} · 炸板 ${broken}`}
        </span>
      </div>
      {props.stale && <StaleNote className="is-inline" at={props.stale.at} reason={props.stale.reason} />}

      {cards.length === 0 ? (
        <p className="kc-ld-none">{t`没有对得上「${props.query.trim()}」的涨停`}</p>
      ) : (
        <ul className="kc-ld-cards" aria-label={t`题材卡`}>
          {cards.map((card, index) => (
            <ThemeCardItem
              key={card.theme}
              card={card}
              index={index}
              name={themeName(card.theme)}
              color={themeColor(colors.get(card.theme))}
              selected={theme === card.theme}
              onSelect={() => setPicked(theme === card.theme ? null : card.theme)}
              clock={props.clock}
              onPick={props.onPick}
              hoverProps={hoverProps}
            />
          ))}
        </ul>
      )}

      <section className="kc-ld-fall" aria-label={t`涨停瀑布图`}>
        <header className="kc-ld-fall-head">
          <b>{t`涨停瀑布`}</b>
          {theme !== null && (
            <Button variant="ghost" size="sm" className="kc-ld-chip" onClick={() => setPicked(null)}>
              {themeName(theme)} ×
            </Button>
          )}
          <span className="kc-ld-legend">
            <i className="kc-ld-key is-sealed" />
            {t`封住`}
            <i className="kc-ld-key is-reopened" />
            {t`开过板`}
            <i className="kc-ld-key is-open" />
            {t`炸板`}
          </span>
        </header>
        <div
          className="kc-ld-chart"
          ref={chartRef}
          style={
            {
              '--ld-row': `${size.row}px`,
              '--ld-bar': `${size.bar}px`,
              '--ld-label': `${size.label}px`,
            } as CSSProperties
          }
        >
          <div className="kc-ld-axis" aria-hidden="true">
            {day !== null &&
              axisTicks(day, density).map((tick) => (
                <span
                  key={`${tick.label}${tick.fold ? '-fold' : ''}`}
                  className={tick.fold ? 'kc-ld-tick is-fold' : 'kc-ld-tick'}
                  style={{ left: `${tick.position * 100}%` }}
                >
                  {tick.fold ? '' : tick.label}
                </span>
              ))}
          </div>
          <div className="kc-ld-rows" role="list">
            {showNow && <i className="kc-ld-now" style={{ left: `${now * 100}%` }} aria-hidden="true" />}
            {bars.length === 0 && <p className="kc-ld-none">{t`这一组都没有封板时点`}</p>}
            {bars.map((bar) => (
              <WaterfallRow
                key={bar.stock.symbol}
                bar={bar}
                color={themeColor(colors.get(bar.stock.theme))}
                density={density}
                trackWidth={chartWidth - size.label}
                onPick={props.onPick}
                hoverProps={hoverProps}
              />
            ))}
          </div>
        </div>
        {untimed.length > 0 && (
          <p className="kc-ld-untimed" data-slot="limit-desk-untimed">
            <span>{t`时点未提供`}</span>
            {untimed.map((stock) => stock.name).join(' · ')}
          </p>
        )}
      </section>
      {hover &&
        createPortal(
          <HoverCard hover={hover} themeName={themeName(hover.stock.theme)} clock={props.clock} />,
          document.body,
        )}
    </div>
  )
}

function ThemeCardItem({
  card,
  index,
  name,
  color,
  selected,
  onSelect,
  clock,
  onPick,
  hoverProps,
}: {
  card: LimitThemeCard
  index: number
  name: string
  color: string
  selected: boolean
  onSelect: () => void
  clock: (time: number) => string
  onPick?: (symbol: string) => void
  hoverProps: HoverProps
}) {
  const { t } = useLingui()
  return (
    <li
      className="kc-ld-card"
      data-slot="limit-theme-card"
      data-theme-key={card.theme}
      data-selected={selected ? '' : undefined}
      style={{ '--ld-color': color } as CSSProperties}
    >
      <Button variant="ghost" className="kc-ld-card-head" aria-pressed={selected} onClick={onSelect}>
        <span className="kc-ld-rank">{String(index + 1).padStart(2, '0')}</span>
        <i className="kc-ld-swatch" aria-hidden="true" />
        <span className="kc-ld-theme" title={name}>
          {name}
        </span>
        <b className="kc-ld-big">{t`${card.count} 家`}</b>
      </Button>
      <p className="kc-ld-stats">
        <span data-strong={card.highest >= 2 ? '' : undefined}>{t`最高 ${card.highest} 板`}</span>
        <span>{t`首板 ${card.firstBoards}`}</span>
        <span data-tone={card.brokenCount > 0 ? 'down' : undefined}>{t`炸板 ${card.brokenCount}`}</span>
      </p>
      <p
        className="kc-ld-catalyst"
        data-slot="limit-theme-catalyst"
        title={card.catalyst?.full ?? t`没有涨停原因`}
        tabIndex={0}
      >
        {card.catalyst?.text ?? '—'}
      </p>
      <ol className="kc-ld-members">
        {card.members.map((member) => (
          <li key={member.symbol}>
            <Button
              variant="ghost"
              className="kc-ld-member"
              data-code={member.symbol}
              onClick={() => onPick?.(member.symbol)}
              {...hoverProps(member)}
            >
              <span className="kc-ld-time">
                {member.firstSealedAt === null ? '—' : clock(member.firstSealedAt).slice(0, 5)}
              </span>
              <span className="kc-ld-name">{member.name}</span>
              <span className="kc-ld-boards" data-strong={member.streak >= 2 ? '' : undefined}>
                {t`${member.streak}板`}
              </span>
            </Button>
          </li>
        ))}
      </ol>
    </li>
  )
}

function WaterfallRow({
  bar,
  color,
  density,
  trackWidth,
  onPick,
  hoverProps,
}: {
  bar: WaterfallBar
  color: string
  density: Density
  /** 条区多宽（px）：判断条头字往哪边写。 */
  trackWidth: number
  onPick?: (symbol: string) => void
  hoverProps: HoverProps
}) {
  const { t } = useLingui()
  const { stock } = bar
  const start = deskAxisPosition(stock.firstSealedAt!)
  const { nameChars } = DENSITY[density]
  const tag = bar.open ? t`炸` : t`${stock.streak}板`
  // 窄格没有名字栏：名字写进条头（放不下截成「模拟沪…」），连板跟在后面；宽格名字在左栏，条头只写板数。
  const head = nameChars > 0 ? `${clipText(stock.name, nameChars + 1)} ${tag}` : tag
  const alignEnd = trackWidth > 0 ? start * trackWidth + headWidth(head) + 4 > trackWidth : start > 0.85
  return (
    <Button
      variant="ghost"
      role="listitem"
      className="kc-ld-row"
      data-slot="limit-fall-row"
      data-code={stock.symbol}
      data-status={stock.status}
      style={{ '--ld-color': color } as CSSProperties}
      onClick={() => onPick?.(stock.symbol)}
      {...hoverProps(stock, true)}
      aria-label={stock.name}
    >
      {nameChars === 0 && <span className="kc-ld-row-name">{stock.name}</span>}
      <span className="kc-ld-track">
        {bar.segments.map((segment) => {
          const from = deskAxisPosition(segment.from)
          const to = deskAxisPosition(segment.to)
          return (
            <i
              key={`${segment.from}-${segment.kind}`}
              className={`kc-ld-seg is-${segment.kind}`}
              style={{ left: `${from * 100}%`, width: `max(2px, ${(to - from) * 100}%)` }}
            />
          )
        })}
        {bar.open && <i className="kc-ld-seg is-open" style={{ left: `${start * 100}%` }} />}
        <span
          className="kc-ld-head"
          data-slot="limit-fall-head"
          data-align={alignEnd ? 'end' : undefined}
          title={nameChars > 0 ? stock.name : undefined}
          style={{ left: `${start * 100}%` }}
        >
          {head}
        </span>
      </span>
    </Button>
  )
}

function HoverCard({ hover, themeName, clock }: { hover: Hover; themeName: string; clock: (time: number) => string }) {
  const updown = use(UpDownContext)
  const { t } = useLingui()
  const { stock } = hover
  const time = (value: number | null) => (value === null ? '—' : clock(value))
  const lines: [string, string][] = [
    [t`题材`, themeName],
    [t`连板`, t`${stock.streak}板`],
    [t`首封`, time(stock.firstSealedAt)],
    ...(stock.status === 'sealed' ? ([[t`最后封板`, time(stock.lastSealedAt)]] as [string, string][]) : []),
    [t`开板`, stock.breaks === null ? '—' : String(stock.breaks)],
    ...(stock.status === 'sealed'
      ? ([[t`封单额`, stock.sealAmount === null ? '—' : cnAmountText(stock.sealAmount)]] as [string, string][])
      : ([[t`状态`, t`炸板未回封`]] as [string, string][])),
  ]
  return (
    <div
      className="kc-an-hovercard kc-ld-hover"
      role="tooltip"
      data-updown={updown}
      style={{
        left: Math.max(8, Math.min(hover.left, window.innerWidth - 288)),
        top: hover.top,
        transform: hover.above ? 'translateY(-100%)' : undefined,
      }}
    >
      <b className="kc-an-hovercard-title">
        {stock.name} <small>{stock.symbol}</small>
      </b>
      <dl>
        {lines.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {stock.reason && (
        <p className="kc-ld-hover-reason">
          <span>{t`涨停原因`}</span>
          {stock.reason}
        </p>
      )}
    </div>
  )
}
