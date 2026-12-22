// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type KeyboardEvent } from 'react'
import type { Datafeed } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { Bell, StickyNote } from 'lucide-react'
import { parseSymbolRef, productName } from '@katanaview/market/catalog'
import { tradesRoundTheClock, type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { pricePrecision, tickSizeOf } from '@katanaview/market/rules'
import { openSourceIds } from '../../connections/connect/connection'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import { translateText } from '../../i18n/translate-message'
import '../../styles/symbol-details.css'
import { AssetIcon, assetName } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { VenueLogo } from '../../ui/VenueLogo'
import { usePanelHost } from '../kit/host'
import { symbolCode, symbolTip } from '../kit/symbol/symbol-identity'
import { MARKET_STATUS_LED, marketStatusName, marketStatusTitle, quoteDelayText } from '../kit/market/market-status'
import { formatCompact } from '@katana-ui/react/quant'
import { RangeBar } from '@katana-ui/react'
import { StreakBadge } from '@katana-ui/react/cn'
import { parseStreakLabel } from '../../analysis/cn-pieces'
import { cnLabelsFor } from '../../analysis/adapters/cn-labels'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { NoSourceLine } from '../kit/NoSourceLine'
import { newsMarketOf } from '../kit/news/news-data'
import { useNewsProvider } from '../kit/news/use-news-provider'
import { SymbolState } from '../kit/symbol/SymbolState'
import type { PanelContext } from '../kit/types'
import { useMarketStatus } from '../kit/market/use-market-status'
import { formatChange, formatPrice, limitOf } from '../kit/symbol/watchlist-model'
import { missingReason } from '../kit/market/missing-reason'
import { useCnColumns, useCnLimitUpInfo, type CnLimitUpInfo } from '../kit/table/use-cn-columns'
import type { CnFields } from '../kit/symbol/watchlist-model'
import type { DataSource } from '../../connections/sources/source-types'
import { levelGroupName, levelName } from './key-level-names'
import {
  ASHARE_VENUES,
  isAshareStock,
  keyLevelsAround,
  sealOf,
  unsourcedBlocks,
  type Book,
  type NearbyDetailLevel,
  type NewsCoverage,
  type UnsourcedBlock,
} from './symbol-details-model'
import { useDepthBook } from './use-depth'
import { SealLine } from './SealLine'
import { SequenceNav } from './SequenceNav'
import { useSequencePosition } from '../kit/symbol/symbol-sequence'
import { SymbolNews } from './SymbolNews'
import {
  PERIODS,
  performanceOf,
  priceChange,
  priceRanges,
  volumeVersusAverage,
  type Period,
  type VolumeBar,
} from './symbol-details-model'
import { useDailyBars, type DailyBars } from './use-daily-bars'
import { useFinancials } from './use-financials'
import { FinancialsView } from '../../analysis/adapters/FinancialsView'

// 品种详情（#1730）：自选下方的一块，联动组里当前品种的行情摘要。内容和次序照 TradingView 的 Watchlist 下方详情区
// （2026-11-10 读自 cn.tradingview.com，AAPL）：品种头 → 现价与涨跌 → 市场状态 → 成交量对 30 日均量的横条 → 新闻 → 关键统计；
// 绩效格（1 周到 1 年）是我们加的，放在最后。没有数据来源的（不覆盖这个市场或没起服务的新闻、非股票的关键统计、没有盘口的五档）不占版面，
// 底部一行灰字写缺哪几块（NoSourceLine，#2357），不画假数据。
// 价和涨跌用自选同一份实时 24 小时行情，所以跟自选同一行一致。

const sign = (value: number) => (value > 0 ? '+' : '')
const tone = (value: number | null | undefined) =>
  value === null || value === undefined || value === 0 ? 'is-flat' : value > 0 ? 'is-up' : 'is-down'

export function SymbolDetailsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  // 上一只 / 下一只（#2720）：在同一联动组的来源列表（自选）里按它此刻显示的顺序切；换品种走面板动作，同组的面板跟着换。
  // 放在就绪判断外面：切到没连接、已下架的品种（空态）时导航与 [ ] 还在，能接着往下切或退回去（#2722 审查）。
  const position = useSequencePosition(ctx.instance.group, ctx.instance.symbol)
  const go = (next: string | null) => {
    if (next !== null) ctx.dispatch({ type: 'symbol', symbol: next })
  }
  // [ 与 ] 只在焦点在这一格里时接（tabIndex=-1 让点到详情里也能拿到焦点）；在输入框里、带修饰键时不接。
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!position || event.altKey || event.ctrlKey || event.metaKey) return
    if ((event.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
    if (event.key === '[' || event.key === ']') {
      event.preventDefault()
      go(event.key === '[' ? position.previous : position.next)
    }
  }
  return (
    <div className="kc-sd-frame" tabIndex={-1} onKeyDown={onKeyDown}>
      {position && <SequenceNav position={position} onGo={go} />}
      {resolved.state !== 'ready' ? (
        <SymbolState
          ctx={ctx}
          resolved={resolved}
          idle={t`选择一个品种看它的行情摘要`}
          offline={t`品种详情不显示任何数字`}
        />
      ) : (
        <Details ctx={ctx} resolved={resolved} />
      )}
    </div>
  )
}

function Details({ ctx, resolved }: { ctx: PanelContext; resolved: Extract<ResolvedSymbol, { state: 'ready' }> }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const { symbol, instrument, source, feed } = resolved
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const live = useLiveQuotes([symbol], connections)
  const quote = live.get(symbol) ?? resolved.quote
  const daily = useDailyBars(feed, source.now, source.id, symbol, source.adjust === true ? 'forward' : 'none')
  // 回放里的数据源走的是历史，不算市场状态（图例同样）。
  const status = useMarketStatus(instrument, source.replay ? null : source.now)
  const delay = quoteDelayText(instrument.delaySeconds)
  const note = useSelector(host.store, (state) => state.prefs.symbolNotes[symbol])
  // A 股（#2168）：加五档与封单；股票另有读全市场快照的关键统计与财务块（ETF、指数不在快照里），别的市场这几块不出现。
  const ashare = ASHARE_VENUES.includes(instrument.venue)
  const stock = isAshareStock(instrument)
  const cn = useCnColumns({ snapshot: stock, limitUp: false })
  const limitUp = useCnLimitUpInfo(symbol, stock)
  const depthSupported = feed.subscribeDepth !== undefined
  // 新闻一节（SymbolNews）只在有新闻源能取时画；不覆盖这个市场、没装新闻包都收进底部那行（#2357）。
  const newsProvider = useNewsProvider('news.feed')
  const news: NewsCoverage = newsMarketOf(symbol) === null ? 'no-market' : newsProvider ? 'covered' : 'no-provider'
  const unsourced = unsourcedBlocks({ stock, ashare, depthSupported, news })
  const blockNames: Record<UnsourcedBlock, string> = {
    news: t`新闻`,
    stats: t`关键统计`,
    depth: t`五档盘口`,
  }
  // 配了就有的块，可见的半句说去哪配；五档的原因（数据源为什么没有盘口）放悬停提示（NoSourceLine）。
  const blockHow: Partial<Record<UnsourcedBlock, string>> = {
    news: t`装新闻包并起新闻服务`,
    depth: t`在「连接 › A 股数据源」指一个有盘口的源`,
  }
  const depthWhy = unsourced.connectable.includes('depth') ? (missingReason(source, 'depth') ?? undefined) : undefined

  return (
    <div className="kc-sd" data-symbol={symbol}>
      <Head ctx={ctx} instrument={instrument} symbol={symbol} note={note} />
      <Price instrument={instrument} quote={quote} />
      {(status !== null || delay !== null) && (
        <div className="kc-sd-status">
          {status !== null && (
            <span
              className={`kc-sd-market is-${status}`}
              title={marketStatusTitle(status, tradesRoundTheClock(instrument))}
              data-market-status={status}
            >
              <Led state={MARKET_STATUS_LED[status]} label={marketStatusName(status)} />
              {marketStatusName(status)}
            </span>
          )}
          {delay !== null && (
            <span className="kc-sd-delay" title={delay}>
              {delay}
            </span>
          )}
        </div>
      )}
      <VolumeSection daily={daily} />
      <RangeSection daily={daily} last={quote?.last} precision={pricePrecision(instrument)} />
      <KeyLevelsSection
        ctx={ctx}
        daily={daily}
        symbol={symbol}
        last={quote?.last}
        limit={ashare ? limitOf(instrument, quote, source.now()) : undefined}
        precision={pricePrecision(instrument)}
      />
      {stock && <LimitUpSection info={limitUp} />}
      {ashare && depthSupported && (
        <DepthSection
          feed={feed}
          source={source}
          symbol={symbol}
          instrument={instrument}
          quote={quote}
          limit={limitOf(instrument, quote, source.now())}
        />
      )}
      {news === 'covered' && <SymbolNews ctx={ctx} symbol={symbol} />}
      {stock && <KeyStats fields={cn.byRef.get(symbol)} why={cn.why.snapshot} loading={cn.status === 'loading'} />}
      {stock && <FinancialsSection symbol={symbol} source={source} />}
      <PerformanceSection daily={daily} last={quote?.last ?? null} />
      <NoSourceLine
        ctx={ctx}
        unsupported={unsourced.unsupported.map((block) => blockNames[block])}
        connectable={unsourced.connectable.map((block) => ({
          name: blockNames[block],
          how: blockHow[block],
          why: block === 'depth' ? depthWhy : undefined,
        }))}
      />
    </div>
  )
}

function Head({
  ctx,
  instrument,
  symbol,
  note,
}: {
  ctx: PanelContext
  instrument: Instrument
  symbol: string
  note: string | undefined
}) {
  const { t } = useLingui()
  const venue = parseSymbolRef(symbol).venue
  const name = instrument.name ?? assetName(instrument.base) ?? instrument.base
  return (
    <header className="kc-sd-head">
      <AssetIcon base={instrument.base} size={28} />
      <div className="kc-sd-id">
        <span className="kc-sd-code" title={symbolTip(symbol, instrument)}>
          <b>{symbolCode(symbol)}</b>
          <Badges instrument={instrument} />
        </span>
        <span className="kc-sd-name">
          {name}
          {venue && (
            <span className="kc-sd-venue">
              <VenueLogo venue={venue} size={12} />
              {translateText(venue.name)}
            </span>
          )}
          <span className="kc-sd-type">{translateText(productName(instrument.product))}</span>
        </span>
      </div>
      <IconButton
        label={note === undefined ? t`写笔记` : t`笔记`}
        title={note}
        className={note === undefined ? undefined : 'has-note'}
        onClick={() => ctx.openPanelDialog('symbolNote', { symbol })}
      >
        <StickyNote />
      </IconButton>
    </header>
  )
}

function Price({ instrument, quote }: { instrument: Instrument; quote: Quote24h | null }) {
  const change = quote ? priceChange(quote.last, quote.changePercent) : null
  const direction = tone(quote?.changePercent)
  const places = pricePrecision(instrument)
  const digits = { minimumFractionDigits: places, maximumFractionDigits: places }
  return (
    <div className="kc-sd-quote">
      <span className="kc-sd-price" data-testid="sd-price">
        {formatPrice(quote?.last, places)}
      </span>
      <span className="kc-sd-currency">{instrument.quote}</span>
      <span className={`kc-sd-change ${direction}`} data-testid="sd-change">
        {change === null ? '—' : `${sign(change)}${change.toLocaleString('en-US', digits)}`}
      </span>
      <span className={`kc-sd-change ${direction}`} data-testid="sd-percent">
        {formatChange(quote?.changePercent)}
      </span>
    </div>
  )
}

function VolumeSection({ daily }: { daily: DailyBars }) {
  const { t } = useLingui()
  const volume = daily.state === 'ready' ? volumeVersusAverage(daily.bars) : null
  return (
    <section className="kc-sd-section" aria-label={t`成交量`}>
      <h4>{t`成交量`}</h4>
      {volume ? (
        <VolumeBarView volume={volume} />
      ) : (
        <p className="kc-sd-empty" data-state={daily.state}>
          {daily.state === 'loading' ? t`正在取日 K…` : t`无数据`}
        </p>
      )}
    </section>
  )
}

/**
 * 价格区间（#2468）：当日与 52 周两根条，现价是条上的游标。照 TradingView 品种详情的同名两条（2026-11-30 读）。
 * 现价跑到区间外（日 K 还没并进这一笔）时条按现价撑开，不把游标画到条外。
 */
function RangeSection({ daily, last, precision }: { daily: DailyBars; last: number | undefined; precision: number }) {
  const { t } = useLingui()
  const ranges = daily.state === 'ready' ? priceRanges(daily.bars) : null
  const format = (value: number) => formatPrice(value, precision)
  return (
    <section className="kc-sd-section" aria-label={t`价格区间`}>
      <h4>{t`价格区间`}</h4>
      {ranges && last !== undefined ? (
        <div className="kc-sd-ranges">
          {(
            [
              [t`当日`, ranges.day],
              [t`52 周`, ranges.year],
            ] as const
          ).map(([label, range]) => (
            <div className="kc-sd-range" key={label}>
              <span className="kc-sd-range-name">{label}</span>
              <RangeBar
                label={label}
                low={Math.min(range.low, last)}
                high={Math.max(range.high, last)}
                value={last}
                format={format}
                marker="triangle"
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="kc-sd-empty" data-state={daily.state}>
          {daily.state === 'loading' ? t`正在取日 K…` : t`无数据`}
        </p>
      )}
    </section>
  )
}

/**
 * 关键价位（#2572，TSP 的关键价位组）：现价两侧最近的各 3 条支撑与阻力，每条写价、离现价的百分比、名字与来源组；
 * A 股另有今天的涨停价、跌停价一组。点一条用它的价建告警（打开现有的告警窗，价已填好）。
 * 算法是图表包的 computeKeyLevels（照 TSP 的 levels.py）；没有日 K 写原因，不画假价位。
 */
function KeyLevelsSection({
  ctx,
  daily,
  symbol,
  last,
  limit,
  precision,
}: {
  ctx: PanelContext
  daily: DailyBars
  symbol: string
  last: number | undefined
  limit: { up: number; down: number } | undefined
  precision: number
}) {
  const { t } = useLingui()
  const around = daily.state === 'ready' ? keyLevelsAround(daily.bars, last, limit, precision) : null
  const heading = <h4>{t`关键价位`}</h4>
  if (!around)
    return (
      <section className="kc-sd-section" aria-label={t`关键价位`} data-testid="sd-levels" data-state={daily.state}>
        {heading}
        <p className="kc-sd-empty">{daily.state === 'loading' ? t`正在取日 K…` : t`无数据`}</p>
      </section>
    )
  const row = (level: NearbyDetailLevel) => {
    const price = formatPrice(level.value, Math.max(2, precision))
    const group = levelGroupName(level.group)
    const name = levelName(level)
    return (
      <li key={`${level.group}-${level.id}-${level.value}`}>
        <button
          type="button"
          className={`kc-sd-level ${level.distance > 0 ? 'is-up' : 'is-down'}`}
          data-group={level.group}
          data-side={level.distance > 0 ? 'above' : 'below'}
          aria-label={t`${name} ${price}（${group}）：建提醒`}
          title={t`在 ${price} 建价格提醒`}
          onClick={() => ctx.openDialog({ type: 'alert', symbol, price: level.value })}
        >
          <span className="kc-sd-level-price">{price}</span>
          <span className="kc-sd-level-distance">{formatChange(level.distance)}</span>
          <span className="kc-sd-level-name">{name}</span>
          <span className="kc-sd-level-group">{group}</span>
          <Bell aria-hidden size={12} />
        </button>
      </li>
    )
  }
  const current = formatPrice(around.price, Math.max(2, precision))
  return (
    <section className="kc-sd-section" aria-label={t`关键价位`} data-testid="sd-levels" data-state="ready">
      {heading}
      {around.above.length + around.below.length === 0 ? (
        <p className="kc-sd-empty">{t`现价附近没有价位`}</p>
      ) : (
        <ul className="kc-sd-levels">
          {[...around.above].reverse().map(row)}
          <li className="kc-sd-level-now" aria-label={t`现价 ${current}`}>
            {current}
          </li>
          {around.below.map(row)}
        </ul>
      )}
    </section>
  )
}

/** 涨停与题材（#2468，A 股股票才有）：今天涨停的写几天几板、首封时刻与涨停原因；表里没有它就是今天没有涨停；取不到写原因。 */
function LimitUpSection({ info }: { info: CnLimitUpInfo }) {
  const { t, i18n } = useLingui()
  // 连板写法（「首板」「3天2板」，模拟源写 first、2/2）认得出就画连板徽标，跟题材卡、涨停池同一个件；认不出照原文写。
  const labels = cnLabelsFor(i18n.locale).streak
  const streak = (label: string) => {
    const value = parseStreakLabel(label)
    return value ? <StreakBadge streak={value} labels={labels} /> : null
  }
  // 首封时刻按交易所时间写（A 股只有北京时间一个时区），跟涨停池、梯队里的「首封」一个口径，不跟显示时区走。
  const clock = (at: number) =>
    new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Shanghai',
    }).format(at)
  return (
    <section className="kc-sd-section" aria-label={t`涨停与题材`} data-testid="sd-limit-up">
      <h4>{t`涨停与题材`}</h4>
      {info.status === 'ready' && info.row ? (
        <div className="kc-sd-limit">
          <p className="kc-sd-limit-head">
            {info.row.streakLabel &&
              (streak(info.row.streakLabel) ?? <span className="kc-sd-limit-streak">{info.row.streakLabel}</span>)}
            {info.row.firstSealedAt !== null && <span>{t`首封 ${clock(info.row.firstSealedAt)}`}</span>}
          </p>
          {info.row.reasons ? (
            <ul className="kc-sd-themes" aria-label={t`题材`}>
              {info.row.reasons.split('+').map((theme) => (
                <li key={theme}>{theme}</li>
              ))}
            </ul>
          ) : (
            <p className="kc-sd-empty">{t`没有涨停原因`}</p>
          )}
        </div>
      ) : (
        <p className="kc-sd-empty" data-state={info.status}>
          {info.status === 'unavailable' ? info.reason : info.status === 'ready' ? t`今天没有涨停` : t`正在取涨停原因…`}
        </p>
      )}
    </section>
  )
}

function VolumeBarView({ volume }: { volume: VolumeBar }) {
  const { t } = useLingui()
  const scale = Math.max(volume.volume, volume.average)
  const volumeText = formatCompact(volume.volume, 'base')
  const averageText = formatCompact(volume.average, 'base')
  return (
    <div className="kc-sd-volume">
      <div className="kc-sd-volume-numbers">
        <span data-testid="sd-volume">{volumeText}</span>
        <span className="kc-sd-average" data-testid="sd-average">
          {t`30 日均量 ${averageText}`}
        </span>
      </div>
      <div
        className="kc-sd-track"
        role="img"
        aria-label={t`成交量 ${volumeText}，30 日均量 ${averageText}`}
        data-testid="sd-volume-bar"
      >
        <i
          className={`kc-sd-fill ${volume.up ? 'is-up' : 'is-down'}`}
          style={{ width: `${(volume.volume / scale) * 100}%` }}
        />
        <i className="kc-sd-mark" style={{ left: `${(volume.average / scale) * 100}%` }} />
      </div>
    </div>
  )
}

function PerformanceSection({ daily, last }: { daily: DailyBars; last: number | null }) {
  const { t } = useLingui()
  const names: Record<Period, string> = {
    '1W': t`1 周`,
    '1M': t`1 个月`,
    '3M': t`3 个月`,
    '6M': t`6 个月`,
    YTD: t`今年以来`,
    '1Y': t`1 年`,
  }
  const result = daily.state === 'ready' ? performanceOf(daily.bars, last, daily.at) : null
  return (
    <section className="kc-sd-section" aria-label={t`绩效`}>
      <h4>{t`绩效`}</h4>
      <div className="kc-sd-perf">
        {PERIODS.map((period) => {
          const value = result?.[period] ?? null
          return (
            <div key={period} className={`kc-sd-cell ${tone(value)}`} data-period={period}>
              <span className="kc-sd-cell-name">{names[period]}</span>
              <span className="kc-sd-cell-value">{value === null ? '—' : formatChange(value)}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** A 股的关键统计：总市值、流通市值、换手率、量比，来自全市场快照（cn.snapshot）；没有的写原因，不拿 0 顶。 */
function KeyStats({
  fields,
  why,
  loading,
}: {
  fields: CnFields | undefined
  why: string | undefined
  loading: boolean
}) {
  const { t } = useLingui()
  const cells: [string, string | null][] = [
    [t`总市值`, fields?.marketCap == null ? null : formatCompact(fields.marketCap, 'base')],
    [t`流通市值`, fields?.floatMarketCap == null ? null : formatCompact(fields.floatMarketCap, 'base')],
    [t`换手率`, fields?.turnoverRate == null ? null : `${fields.turnoverRate.toFixed(2)}%`],
    [t`量比`, fields?.volumeRatio == null ? null : fields.volumeRatio.toFixed(2)],
  ]
  const reason = fields ? undefined : (why ?? (loading ? t`正在取 A 股快照…` : t`A 股快照里没有这只品种`))
  return (
    <section className="kc-sd-section" aria-label={t`关键统计`}>
      <h4>{t`关键统计`}</h4>
      <div className="kc-sd-perf" data-testid="sd-stats">
        {cells.map(([name, value]) => (
          <div key={name} className="kc-sd-cell is-flat" title={value === null ? reason : undefined}>
            <span className="kc-sd-cell-name">{name}</span>
            <span className="kc-sd-cell-value">{value ?? '—'}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

/**
 * 五档与封单（TSP L06、L07）：数据源有盘口就订阅，卖五到卖一、买一到买五，涨停（跌停）时写封死还是没封死与封单量、封单额；
 * 没有盘口的数据源写原因与怎么办，不画假盘口。
 */
function DepthSection({
  feed,
  source,
  symbol,
  instrument,
  quote,
  limit,
}: {
  feed: Datafeed
  source: DataSource
  symbol: string
  instrument: Instrument
  quote: Quote24h | null
  limit: { up: number; down: number } | undefined
}) {
  const { t } = useLingui()
  const depth = useDepthBook(feed, symbol, true)
  const [by, setBy] = useState<'qty' | 'amount'>('qty')
  const heading = <h4>{t`五档与封单`}</h4>
  if (depth.state !== 'ready')
    return (
      <section className="kc-sd-section" aria-label={t`五档与封单`} data-testid="sd-depth" data-state="loading">
        {heading}
        <p className="kc-sd-empty">{t`正在取五档…`}</p>
      </section>
    )
  const { book } = depth
  const seal = quote
    ? sealOf(quote.last, limit, book, tickSizeOf(instrument, source.now()))
    : ({ state: 'none' } as const)
  const precision = pricePrecision(instrument)
  const asks = [...book.asks].reverse()
  return (
    <section className="kc-sd-section" aria-label={t`五档与封单`} data-testid="sd-depth" data-state="ready">
      {heading}
      <div className="kc-sd-book" role="table" aria-label={t`五档盘口`}>
        {asks.map((level, index) => (
          <BookRow
            key={`a${level.price}`}
            label={t`卖${asks.length - index}`}
            level={level}
            side="ask"
            precision={precision}
          />
        ))}
        {book.bids.map((level, index) => (
          <BookRow key={`b${level.price}`} label={t`买${index + 1}`} level={level} side="bid" precision={precision} />
        ))}
      </div>
      <SealLine seal={seal} by={by} onBy={setBy} precision={precision} live={depth.live} />
    </section>
  )
}

function BookRow({
  label,
  level,
  side,
  precision,
}: {
  label: string
  level: Book['bids'][number]
  side: 'ask' | 'bid'
  precision: number
}) {
  return (
    <div role="row" className={`kc-sd-book-row is-${side}`}>
      <span role="cell">{label}</span>
      <span role="cell" className="kc-sd-book-price">
        {formatPrice(level.price, precision)}
      </span>
      <span role="cell" className="kc-sd-book-qty">
        {formatCompact(level.amount, 'base')}
      </span>
    </div>
  )
}

/** 财务（#2756）：核心指标卡、三表与报告期对比，按数据源时钟那天的公告日对齐；视图同看板的「财务分析」。 */
function FinancialsSection({ symbol, source }: { symbol: string; source: DataSource }) {
  const { t } = useLingui()
  const data = useFinancials(symbol, source.now)
  return (
    <section className="kc-sd-section is-financials" aria-label={t`财务`} data-testid="sd-financials">
      <h4>{t`财务`}</h4>
      <FinancialsView rows={data.rows} reason={data.reason} date={data.date} replay={source.replay} bounded />
    </section>
  )
}
