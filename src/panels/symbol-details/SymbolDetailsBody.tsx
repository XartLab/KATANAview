// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState, type ReactNode, type KeyboardEvent } from 'react'
import type { Datafeed } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import type { MarketStatus } from '@katanaview/market/market-status'
import { parseSymbolRef, productName } from '@katanaview/market/catalog'
import { tradesRoundTheClock, type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { pricePrecision, tickSizeOf } from '@katanaview/market/rules'
import { openSourceIds } from '../../connections/connect/connection'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import { translateText } from '../../i18n/translate-message'
import '../../styles/symbol-details.css'
import { assetName } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { Grid, Stack, Tag } from '@katana-ui/react'
import { Card, CardTitle, CardDescription, Collapsible, CollapsibleContent, CollapsibleTrigger } from '@katana-ui/react'
import { SeasonalChart, seasonalSeries } from '@katana-ui/react/quant'
import { zoneOffsetLabel } from '../../time/zone'
import { formatDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { technicalRating, RATING_BARS, type RatingGroupKey } from '../../analysis/technical-rating'
import { RatingBreakdown } from '../../analysis/adapters/RatingBreakdown'
import { RatingGauge, RangeBar, KeyStats, ChangeText, SymbolInfo, type KeyStatItem } from '@katana-ui/react/quotes'
import { usePanelHost } from '../kit/host'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { symbolCode, symbolTip } from '../kit/symbol/symbol-identity'
import { marketStatusName, marketStatusTitle, quoteDelayText } from '../kit/market/market-status'
import { formatCompact } from '@katana-ui/react/quant'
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
import { formatAmount, formatFunding, formatPrice, limitOf } from '../kit/symbol/watchlist-model'
import { missingReason } from '../kit/market/missing-reason'
import { useCnColumns, useCnLimitUpInfo, type CnLimitUpInfo } from '../kit/table/use-cn-columns'
import type { CnFields } from '../kit/symbol/watchlist-model'
import type { DataSource } from '../../connections/sources/source-types'
import {
  ASHARE_VENUES,
  isAshareStock,
  sealOf,
  unsourcedBlocks,
  type Book,
  type NewsCoverage,
  type UnsourcedBlock,
} from './symbol-details-model'
import { useDepthBook } from './use-depth'
import { SealLine } from './SealLine'
import { useSequencePosition } from '../kit/symbol/symbol-sequence'
import { SymbolNews } from './SymbolNews'
import {
  PERIODS,
  performanceOf,
  priceChange,
  utcDayChange,
  priceRanges,
  volumeVersusAverage,
  type Period,
} from './symbol-details-model'
import { useDailyBars, type DailyBars } from './use-daily-bars'
import { useFinancials } from './use-financials'
import { FinancialsView } from '../../analysis/adapters/FinancialsView'
import { FinAiProvider } from '../kit/fin-ai/FinAiProvider'

// 品种详情（#1730）：自选下方的一块，联动组里当前品种的行情摘要。内容和次序照 TradingView 的 Watchlist 下方详情区
// 2027-01-02 在 cn.tradingview.com/chart 自选下方实测：品种、交易所与状态、报价、新闻、关键统计。
// 不覆盖的新闻不占位，报价时间只取行情源的时间戳。
// 底部一行灰字写缺哪几块（NoSourceLine，#2357），不画假数据。
// 价和涨跌用自选同一份实时 24 小时行情，所以跟自选同一行一致。

export function SymbolDetailsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  // 上一只 / 下一只（#2720）：在同一联动组的来源列表（自选）里按它此刻显示的顺序切；换品种走面板动作，同组的面板跟着换。
  // 放在就绪判断外面：切到没连接、已下架的品种（空态）时导航与 [ ] 还在，能接着往下切或退回去（#2722 审查）。
  const position = useSequencePosition(ctx.instance.group, ctx.instance.symbol)
  const go = (next: string | null) => {
    if (next !== null) openSymbolOnChart(ctx, host, next)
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
  // A 股（#2168）：加五档与封单；股票另有读全市场快照的关键统计与财务块（ETF、指数不在快照里），别的市场这几块不出现。
  const ashare = ASHARE_VENUES.includes(instrument.venue)
  const stock = isAshareStock(instrument)
  const crypto = instrument.category === 'crypto'
  const okx = crypto && instrument.venue === 'OKX'
  const newsQuery = okx ? instrument.base : undefined
  const cn = useCnColumns({ snapshot: stock, limitUp: false })
  const limitUp = useCnLimitUpInfo(symbol, stock)
  const depthSupported = feed.subscribeDepth !== undefined
  // 新闻一节（SymbolNews）只在有新闻源能取时画；不覆盖这个市场、没装新闻包都收进底部那行（#2357）。
  const newsProvider = useNewsProvider('news.feed')
  const news: NewsCoverage =
    newsMarketOf(symbol) === null && !newsQuery ? 'no-market' : newsProvider ? 'covered' : 'no-provider'
  const unsourced = unsourcedBlocks({ ashare, depthSupported, news })
  const blockNames: Record<UnsourcedBlock, string> = {
    news: t`新闻`,
    depth: t`五档盘口`,
  }
  // 配了就有的块，可见的半句说去哪配；五档的原因（数据源为什么没有盘口）放悬停提示（NoSourceLine）。
  const blockHow: Record<UnsourcedBlock, string> = {
    news: t`装新闻包并起新闻服务`,
    depth: t`在「连接 › A 股数据源」指一个有盘口的源`,
  }
  const depthWhy = unsourced.connectable.includes('depth') ? (missingReason(source, 'depth') ?? undefined) : undefined

  const venue = parseSymbolRef(symbol).venue
  const precision = pricePrecision(instrument)
  const zone = useDisplayZone()
  const last = quote?.last ?? Number.NaN
  const dayChange = okx && daily.state === 'ready' ? utcDayChange(daily.bars, daily.at, last) : null
  const changePct = dayChange ?? quote?.changePercent
  const updated = quote?.quoteTime
  const stamp = updated !== undefined && Number.isFinite(updated) && updated > 0 ? updated : undefined
  const dailyAt = daily.state === 'ready' ? daily.at : undefined
  const name = instrument.name ?? assetName(instrument.base) ?? instrument.base
  const volume = useVolumeStats(daily, instrument, status)
  const tick = formatPrice(tickSizeOf(instrument, source.now()), precision)
  const specs = { id: 'tick', label: t`最小变动价位`, value: tick, unit: instrument.quote }
  const ranges = daily.state === 'ready' && Number.isFinite(last) ? priceRanges(daily.bars) : null
  const statusTitle = status === null ? undefined : marketStatusTitle(status, tradesRoundTheClock(instrument))
  return (
    <div key={symbol} className="kc-sd" data-market={crypto ? 'crypto' : 'security'} data-symbol={symbol}>
      <div className="kc-sd-summary" data-market-status={status ?? undefined} title={statusTitle}>
        <SymbolInfo
          label={symbolTip(symbol, instrument)}
          symbol={symbolCode(symbol)}
          name={
            okx && instrument.product === 'perp'
              ? t`${instrument.base}${instrument.quote} 永续合约`
              : crypto && !instrument.name
                ? [name, instrument.quote, translateText(productName(instrument.product))].join(' · ')
                : name
          }
          last={last}
          change={changePct !== undefined ? (priceChange(last, changePct) ?? Number.NaN) : Number.NaN}
          changePct={changePct ?? Number.NaN}
          live={false}
          footer={
            okx ? (
              <span>
                {dayChange !== null ? t`较 UTC 前收` : t`过去 24 小时`}
                {stamp !== undefined
                  ? t` · 行情更新 ${formatDayMinute(stamp, zone)} ${zoneOffsetLabel(zone, stamp)}`
                  : dailyAt !== undefined
                    ? t` · 日线更新 ${formatDayMinute(dailyAt, zone)} ${zoneOffsetLabel(zone, dailyAt)}`
                    : null}
              </span>
            ) : stamp !== undefined ? (
              t`最后更新于 ${formatDayMinute(stamp, zone)} ${zoneOffsetLabel(zone, stamp)}`
            ) : undefined
          }
          unit={instrument.quote}
          formatPrice={(value) => (Number.isFinite(value) ? formatPrice(value, precision) : '—')}
          className={Number.isFinite(changePct) ? undefined : 'is-missing-change'}
        />
        <div className="kc-sd-meta" title={symbolTip(symbol, instrument)}>
          <Tag>{venue ? translateText(venue.name) : instrument.venue}</Tag>
          {status !== null && (
            <Tag
              data-slot="symbol-info-status"
              title={statusTitle}
              tone={status === 'open' ? 'ok' : status === 'closed' ? 'neutral' : 'warn'}
            >
              {marketStatusName(status)}
            </Tag>
          )}
          {delay !== null && <Tag tone="warn">{delay}</Tag>}
        </div>
      </div>
      <div className="kc-sd-body">
        {news === 'covered' && <SymbolNews ctx={ctx} symbol={symbol} query={newsQuery} />}
        {stock ? (
          <StockKeyStats
            volume={volume}
            fields={cn.byRef.get(symbol)}
            why={cn.why.snapshot}
            loading={cn.status === 'loading'}
          />
        ) : crypto ? null : (
          <QuoteStats volume={volume} instrument={instrument} quote={quote} now={source.now()} />
        )}
        <PerformanceSection crypto={crypto} daily={daily} last={quote?.last ?? null} />
        <Seasonality daily={daily} ashare={ashare} />
        {(crypto || stock) && <DailyRating key={symbol} daily={daily} />}
        <MarketDetails crypto={crypto}>
          {crypto && <QuoteStats volume={volume} instrument={instrument} quote={quote} now={source.now()} />}
          <section className="kc-sd-section" aria-label={t`价格区间`}>
            <CardTitle role="heading" aria-level={4}>{t`价格区间`}</CardTitle>
            {ranges ? (
              <div className="k-syminfo-ranges">
                {[
                  { id: 'day', period: t`日内`, ...ranges.day },
                  { id: 'year', period: ranges.fullYear ? t`52 周` : t`历史不足 52 周`, ...ranges.year },
                ].map(({ id, period, low, high }) => {
                  const title =
                    low === high && low === last
                      ? t`${period} · 高低相同 · ${instrument.quote}`
                      : t`${period}低 / 高 · ${instrument.quote}`
                  return (
                    <RangeBar
                      key={id}
                      label={title}
                      title={title}
                      marker="triangle"
                      low={Math.min(last, low)}
                      high={Math.max(last, high)}
                      value={last}
                      format={(value) => formatPrice(value, precision)}
                    />
                  )
                })}
              </div>
            ) : (
              <p className="kc-sd-empty" data-state={daily.state}>
                {daily.state === 'loading' ? t`正在取日 K…` : t`无数据`}
              </p>
            )}
          </section>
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
          {stock && <FinancialsSection ctx={ctx} symbol={symbol} source={source} />}
          <section className="kc-sd-section">
            <CardTitle role="heading" aria-level={4}>{t`概览`}</CardTitle>
            <Card>
              <KeyStats
                layout="inline"
                title={t`交易规格`}
                items={[
                  {
                    id: 'product',
                    label: t`类型`,
                    value: (
                      <span>
                        {translateText(productName(instrument.product))} <Badges instrument={instrument} />
                      </span>
                    ),
                  },
                  { id: 'venue', label: t`交易所`, value: venue ? translateText(venue.name) : instrument.venue },
                  { id: 'quote', label: t`计价货币`, value: instrument.quote },
                  specs,
                ]}
              />
            </Card>
          </section>
          <NoSourceLine
            ctx={ctx}
            unsupported={unsourced.unsupported.map((block) => blockNames[block])}
            connectable={unsourced.connectable.map((block) => ({
              name: blockNames[block],
              how: blockHow[block],
              why: block === 'depth' ? depthWhy : undefined,
            }))}
          />
        </MarketDetails>
      </div>
    </div>
  )
}

function MarketDetails({ crypto, children }: { crypto: boolean; children: ReactNode }) {
  const { t } = useLingui()
  if (!crypto) return <>{children}</>
  return (
    <Collapsible as={Card} slot="card">
      <CollapsibleTrigger>{t`市场数据与交易规格`}</CollapsibleTrigger>
      <CollapsibleContent bare>
        <div className="kc-sd-body">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function QuoteStats({
  volume,
  instrument,
  quote,
  now,
}: {
  volume: KeyStatItem[]
  instrument: Instrument
  quote: Quote24h | null
  now: number
}) {
  const { t } = useLingui()
  const precision = pricePrecision(instrument, now)
  const price = (value: number) => formatPrice(value, precision)
  const fields: KeyStatItem[] = [
    ...volume,
    {
      id: 'volume',
      label: t`24 小时成交额`,
      value: formatAmount(quote?.quoteVolume),
      unit: quote ? instrument.quote : undefined,
    },
  ]
  if (quote?.prevClose !== undefined)
    fields.push({ id: 'prevClose', label: t`昨收`, value: price(quote.prevClose), unit: instrument.quote })
  if (quote?.markPrice !== undefined)
    fields.push({ id: 'markPrice', label: t`标记价`, value: price(quote.markPrice), unit: instrument.quote })
  if (quote?.openInterest !== undefined)
    fields.push({
      id: 'openInterest',
      label: t`持仓量`,
      value: formatAmount(quote.openInterest),
      unit: instrument.quote,
    })
  if (quote?.fundingRate !== undefined)
    fields.push({ id: 'fundingRate', label: t`资金费率`, value: formatFunding(quote.fundingRate), unit: undefined })
  return <StatsCard items={fields} />
}

function StatsCard({ items, reason }: { items: KeyStatItem[]; reason?: string | null }) {
  const { t } = useLingui()
  const title = t`关键统计`
  return (
    <Collapsible defaultOpen className="kc-sd-section" data-testid="sd-stats">
      <CardTitle role="heading" aria-level={4}>
        {title}
      </CardTitle>
      <Card>
        <KeyStats layout="inline" title={title} items={items.slice(0, 2)} />
        {items.length > 2 && (
          <>
            <CollapsibleContent bare>
              <KeyStats layout="inline" title={t`更多统计`} items={items.slice(2)} />
            </CollapsibleContent>
            <CollapsibleTrigger aria-label={t`展开或收起关键统计`}>{t`更多统计`}</CollapsibleTrigger>
          </>
        )}
      </Card>
      {reason && <p className="kc-sd-empty">{reason}</p>}
    </Collapsible>
  )
}

function useVolumeStats(daily: DailyBars, instrument: Instrument, status: MarketStatus | null): KeyStatItem[] {
  const { t } = useLingui()
  const bar = daily.state === 'ready' ? daily.bars.at(-1) : undefined
  const volume = daily.state === 'ready' ? volumeVersusAverage(daily.bars) : null
  // OKX 的永续和现货在 mapping.ts 都已转成基础币，A 股行情按股（基金按份）。
  const unit =
    instrument.kind === 'fund'
      ? t`份`
      : isAshareStock(instrument)
        ? t`股`
        : instrument.category === 'crypto'
          ? instrument.base
          : null
  const state = status === null ? t`日 K` : status === 'closed' || status === 'post' ? t`已收盘` : t`未收盘累计`
  const text = (n: number) => `${formatCompact(n, 'base')} ${unit}`
  if (!bar || !unit || !Number.isFinite(bar.volume) || bar.volume < 0) return []
  const date = new Date(bar.time).toISOString().slice(5, 10)
  return [
    {
      id: 'daily-volume',
      label: t`成交量 · ${date} ${state}`,
      value: text(bar.volume),
      unit: volume ? t`(${(bar.volume / volume.average).toFixed(2)}× 均量)` : undefined,
    },
    { id: 'average-volume', label: t`前 30 日全天均量`, value: volume ? text(volume.average) : '—' },
  ]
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
      <CardTitle role="heading" aria-level={4}>{t`涨停与题材`}</CardTitle>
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

// 用户提供的 TradingView 详情（2027-01-01）叠加最近三个自然年。首年缺年初基准时不画残年。
function Seasonality({ daily, ashare }: { daily: DailyBars; ashare: boolean }) {
  const { t } = useLingui()
  const years = useMemo(() => {
    if (daily.state !== 'ready') return []
    const offset = ashare ? 8 * 60 * 60 * 1000 : 0
    const series = seasonalSeries(
      daily.bars.map((bar) => ({ time: bar.time, value: bar.close })),
      offset,
    )
    return series
      .filter((year, index) => index > 0 || year.points[0]?.day === 0)
      .slice(-3)
      .reverse()
  }, [daily, ashare])
  const [expanded, setExpanded] = useState(false)
  if (years.length < 2) return null
  return (
    <section className="kc-sd-section" aria-label={t`季节性`}>
      <CardTitle role="heading" aria-level={4}>{t`季节性`}</CardTitle>
      <Collapsible open={expanded} onOpenChange={setExpanded} as={Card} slot="card">
        <SeasonalChart
          years={years}
          height={expanded ? 300 : 160}
          actionLabels={
            expanded
              ? { group: t`季节性操作`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }
              : undefined
          }
          tableLabel={t`各年累计涨跌幅`}
          legendPosition="bottom"
          labels={{
            chart: t`各年累计涨跌幅`,
            legend: t`年份`,
            months: Array.from({ length: 12 }, (_, i) => t`${i + 1}月`),
            empty: t`无数据`,
          }}
        />
        <CollapsibleContent bare>
          <CardDescription>{t`按日线收盘价对比历年累计涨跌幅`}</CardDescription>
        </CollapsibleContent>
        <CollapsibleTrigger>{expanded ? t`收起季节性` : t`更多季节性`}</CollapsibleTrigger>
      </Collapsible>
    </section>
  )
}

function DailyRating({ daily }: { daily: DailyBars }) {
  const { t } = useLingui()
  const [open, setOpen] = useState<ReadonlySet<RatingGroupKey>>(() => new Set())
  const rating = useMemo(
    () => (daily.state === 'ready' ? technicalRating(daily.bars.slice(-RATING_BARS)) : null),
    [daily],
  )
  if (!rating || rating.all.score === null) return null
  return (
    <section className="kc-sd-section" aria-label={t`技术指标`}>
      <CardTitle role="heading" aria-level={4}>{t`技术指标 · 日线`}</CardTitle>
      <Collapsible as={Card} slot="card">
        <RatingGauge
          className="self-center"
          label={t`日线技术评级`}
          score={rating.all.score}
          zones={[t`强偏空`, t`偏空`, t`中性`, t`偏多`, t`强偏多`]}
        />
        <CollapsibleContent bare>
          <RatingBreakdown items={rating.items} open={open} onOpenChange={setOpen} />
        </CollapsibleContent>
        <CollapsibleTrigger>{t`技术指标明细`}</CollapsibleTrigger>
      </Collapsible>
    </section>
  )
}

function PerformanceSection({ daily, last, crypto }: { crypto: boolean; daily: DailyBars; last: number | null }) {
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
    <section className="kc-sd-section" aria-label={t`品种区间涨跌`}>
      <CardTitle
        role="heading"
        aria-level={4}
        title={last === null ? t`区间涨跌 · 收盘价相对期初前收` : t`区间涨跌 · 最新价相对期初前收`}
      >{t`表现`}</CardTitle>
      <Grid role="list" gap="space-2" className="kc-sd-performance">
        {PERIODS.map((period) => {
          const change = result?.[period]
          return (
            <Stack key={period} role="listitem" gap="space-1" className="items-center py-2">
              <CardDescription>{crypto ? period : names[period]}</CardDescription>
              {change == null ? '—' : <ChangeText value={change} className="font-semibold" />}
            </Stack>
          )
        })}
      </Grid>
    </section>
  )
}

/** A 股的关键统计：总市值、流通市值、换手率、量比，来自全市场快照（cn.snapshot）；没有的写原因，不拿 0 顶。 */
function StockKeyStats({
  volume,
  fields,
  why,
  loading,
}: {
  volume: KeyStatItem[]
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
    <StatsCard
      reason={reason}
      items={[...volume, ...cells.map(([label, value]) => ({ id: label, label, value: value ?? '—' }))]}
    />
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
  const heading = <CardTitle role="heading" aria-level={4}>{t`五档与封单`}</CardTitle>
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

/**
 * 财务（#2756）：核心指标卡、三表与报告期对比，按数据源时钟那天的公告日对齐；视图同看板的「财务分析」。
 * 工具条上有「AI 财务分析」（#3009，FinAiProvider 放进件的插口）。
 */
function FinancialsSection({ ctx, symbol, source }: { ctx: PanelContext; symbol: string; source: DataSource }) {
  const { t } = useLingui()
  const data = useFinancials(symbol, source.now)
  return (
    <section className="kc-sd-section is-financials" aria-label={t`财务`} data-testid="sd-financials">
      <CardTitle role="heading" aria-level={4}>{t`财务`}</CardTitle>
      <FinAiProvider openDialog={ctx.openDialog}>
        <FinancialsView
          rows={data.rows}
          reason={data.reason}
          date={data.date}
          replay={source.replay}
          bounded
          symbol={symbol}
        />
      </FinAiProvider>
    </section>
  )
}
