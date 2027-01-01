// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed } from '@katanaview/chart'
import { coreMetrics } from '@katanaview/market/cn-financials'
import { parseSymbolRef, productName } from '@katanaview/market/catalog'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { localClock, pricePrecision } from '@katanaview/market/rules'
import { formatCompact } from '@katana-ui/react/quant'
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import {
  financialsAt,
  METRIC_CARDS,
  numberText,
  percentText,
  periodName,
  reasonText,
  toneOf,
} from '../../analysis/financials-model'
import { openSourceIds } from '../../connections/connect/connection'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import type { DataSource } from '../../connections/sources/source-types'
import { translateText } from '../../i18n/translate-message'
import { AssetIcon, assetName } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { PreviewCandles } from '../../ui/PreviewCandles'
import { PreviewIntraday } from '../../ui/PreviewIntraday'
import { Segmented } from '../../ui/Segmented'
import { usePanelHost } from '../kit/host'
import { axisMinutes, axisOf } from '../kit/market/intraday-axis'
import { MARKET_STATUS_LED, marketStatusName } from '../kit/market/market-status'
import { useMarketStatus } from '../kit/market/use-market-status'
import { useIntradayBars } from '../kit/market/use-intraday-bars'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { symbolCode } from '../kit/symbol/symbol-identity'
import type { CnData } from '../kit/table/use-cn-columns'
import { formatChange, formatPrice, limitOf } from '../kit/symbol/watchlist-model'
import {
  axisTicks,
  DAILY_COUNTS,
  haltOf,
  todayBar,
  intradayRange,
  intradaySeries,
  lastDaily,
  type DailyCount,
  type Halt,
} from './preview-model'
import { ASHARE_VENUES, isAshareStock, performanceOf, PERIODS, priceChange, type Period } from './symbol-details-model'
import { useDailyBars, type DailyBars } from './use-daily-bars'
import { useFinancials } from './use-financials'
import { useHolding, type Holding } from './use-holding'

// 个股预览（#2985）里一只品种的内容：信息条（名称代码、现价涨跌、涨跌停价、ST / 北交所 / 科创标、停牌、有持仓时的 T+1 可卖）、
// 分时、日 K（60 / 120 根）、关键统计、财务摘要。取数全用品种详情现成的几个 hook（use-daily-bars、use-financials、实时行情、A 股快照），
// 跟品种详情面板同一份口径；取不到的格写原因，不画假数据（AGENTS.md 产品底线）。
// 浮层同时挂着前后各一只（预取），不在看的那两只 hidden 为 true：照常取数、照常排版（叠在同一格里，visibility 藏起来，图量得到宽，翻过来不跳），
// 只是看不见、读屏与键盘跳过（aria-hidden、inert）。

/** 两张小图的高（像素，含刻度行）：宽屏下两张叠起来正好跟右栏齐平，窄屏照旧（我们定的，截图里调过）。 */
const INTRADAY_H = 196
const DAILY_H = 176

/** 分时多取的几根：集合竞价与边界（同多股分时的 SLACK）。 */
const SLACK = 60

export function PreviewPane({
  symbol,
  hidden,
  cn,
  dailyCount,
  onDailyCount,
  onConnect,
}: {
  symbol: string
  hidden: boolean
  cn: CnData
  dailyCount: DailyCount
  onDailyCount: (count: DailyCount) => void
  /** 打开连接窗（没连行情时的按钮）。 */
  onConnect: () => void
}) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(symbol)
  return (
    <div
      className="kc-pv-pane"
      data-symbol={symbol}
      data-state={resolved.state}
      data-hidden={hidden || undefined}
      aria-hidden={hidden || undefined}
      inert={hidden || undefined}
    >
      {resolved.state === 'ready' ? (
        <Ready resolved={resolved} cn={cn} dailyCount={dailyCount} onDailyCount={onDailyCount} />
      ) : (
        <NotReady resolved={resolved} onConnect={onConnect} />
      )}
      {resolved.state !== 'ready' && <span className="sr-only">{t`个股预览：${symbol}`}</span>}
    </div>
  )
}

/** 还不能取数时：头上照样写代码（翻页时知道停在哪只），下面一句原因与下一步；版面跟就绪时一样大，不跳。 */
function NotReady({
  resolved,
  onConnect,
}: {
  resolved: Exclude<ResolvedSymbol, { state: 'ready' }>
  onConnect: () => void
}) {
  const { t } = useLingui()
  const symbol = resolved.state === 'idle' ? '' : resolved.symbol
  const [title, body] =
    resolved.state === 'serviceDown'
      ? [t`本机服务断了`, t`正在重连本机服务，连上后自动恢复。`]
      : resolved.state === 'offline'
        ? [t`没有行情`, t`这只品种的数据源还没连接，预览里不显示任何数字。`]
        : resolved.state === 'unknown'
          ? [t`数据源里没有这只品种`, t`代码写错了、已退市，或这个数据源不提供它。`]
          : resolved.state === 'failed'
            ? [t`品种目录没取到`, resolved.message]
            : [t`正在取品种信息…`, '']
  return (
    <>
      <header className="kc-pv-info">
        <div className="kc-pv-id">
          <span className="kc-pv-name">{symbolCode(symbol)}</span>
          <span className="kc-pv-code">{symbol}</span>
        </div>
      </header>
      <div className="kc-pv-blank" data-testid="pv-blank">
        {resolved.state === 'loading' ? (
          <Skeleton label={title} lines={6} />
        ) : (
          <>
            <p className="kc-pv-blank-title">{title}</p>
            {body && <p className="kc-pv-blank-body">{body}</p>}
            {resolved.state === 'offline' && (
              <Button onClick={onConnect}>{t({ message: '连接…', context: 'button' })}</Button>
            )}
          </>
        )}
      </div>
    </>
  )
}

function Ready({
  resolved,
  cn,
  dailyCount,
  onDailyCount,
}: {
  resolved: Extract<ResolvedSymbol, { state: 'ready' }>
  cn: CnData
  dailyCount: DailyCount
  onDailyCount: (count: DailyCount) => void
}) {
  const host = usePanelHost()
  const { symbol, instrument, source, feed } = resolved
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const live = useLiveQuotes([symbol], connections)
  const quote = live.get(symbol) ?? resolved.quote
  const daily = useDailyBars(feed, source.now, source.id, symbol, source.adjust === true ? 'forward' : 'none')
  const status = useMarketStatus(instrument, source.replay ? null : source.now)
  const stock = isAshareStock(instrument)
  const ashare = ASHARE_VENUES.includes(instrument.venue)
  const now = source.now()
  const limit = ashare ? limitOf(instrument, quote, now) : undefined
  const timeZone = axisOf(instrument, now).timeZone
  const today = todayBar(daily.state === 'ready' ? (daily.bars.at(-1) ?? null) : null, now, timeZone)
  const halt = haltOf(stock, status, quote, today, now, timeZone)
  const holding = useHolding(instrument, now)
  return (
    <>
      <Info
        instrument={instrument}
        symbol={symbol}
        quote={quote}
        limit={limit}
        halt={halt}
        holding={holding}
        status={status}
      />
      <div className="kc-pv-body">
        <div className="kc-pv-charts">
          <IntradaySection
            feed={feed}
            source={source}
            symbol={symbol}
            instrument={instrument}
            quote={quote}
            limit={limit}
            halt={halt}
          />
          <DailySection
            daily={daily}
            instrument={instrument}
            timeZone={timeZone}
            count={dailyCount}
            onCount={onDailyCount}
          />
        </div>
        <aside className="kc-pv-side">
          <StatsSection
            daily={daily}
            today={today}
            quote={quote}
            instrument={instrument}
            cn={stock ? cn : null}
            symbol={symbol}
          />
          <PerformanceSection daily={daily} last={quote?.last ?? null} />
          {stock ? <FinancialsSection symbol={symbol} source={source} /> : <NoFinancials />}
        </aside>
      </div>
    </>
  )
}

const tone = (value: number | null | undefined) =>
  value === null || value === undefined || value === 0 ? 'is-flat' : value > 0 ? 'is-up' : 'is-down'

function Info({
  instrument,
  symbol,
  quote,
  limit,
  halt,
  holding,
  status,
}: {
  instrument: Instrument
  symbol: string
  quote: Quote24h | null
  limit: { up: number; down: number } | undefined
  halt: Halt
  holding: Holding | null
  status: ReturnType<typeof useMarketStatus>
}) {
  const { t } = useLingui()
  const venue = parseSymbolRef(symbol).venue
  const name = instrument.name ?? assetName(instrument.base) ?? instrument.base
  const places = pricePrecision(instrument)
  const change = quote ? priceChange(quote.last, quote.changePercent) : null
  const digits = { minimumFractionDigits: places, maximumFractionDigits: places }
  const direction = tone(quote?.changePercent)
  const held = holding ? Number(holding.held).toLocaleString('en-US') : ''
  const sellable = holding ? Number(holding.sellable).toLocaleString('en-US') : ''
  const locked = holding ? Number(holding.locked) : 0
  return (
    <header className="kc-pv-info">
      <span className="kc-pv-icon">
        <AssetIcon base={instrument.base} size={32} />
      </span>
      <div className="kc-pv-id">
        <span className="kc-pv-name" title={name} data-testid="pv-name">
          {name}
        </span>
        <span className="kc-pv-code">
          <b data-testid="pv-code">{symbolCode(symbol)}</b>
          {venue && <span>{translateText(venue.name)}</span>}
          <span>{translateText(productName(instrument.product))}</span>
          <Badges instrument={instrument} />
        </span>
      </div>
      <div className="kc-pv-quote">
        <span className={`kc-pv-price ${direction}`} data-testid="pv-price">
          {formatPrice(quote?.last, places)}
        </span>
        <span className={`kc-pv-change ${direction}`}>
          <span>{change === null ? '—' : `${change > 0 ? '+' : ''}${change.toLocaleString('en-US', digits)}`}</span>
          <span data-testid="pv-percent">{formatChange(quote?.changePercent)}</span>
        </span>
      </div>
      <ul className="kc-pv-chips" aria-label={t`交易状态`}>
        {status !== null && (
          <li className="kc-pv-chip is-status" data-market-status={status}>
            <Led state={MARKET_STATUS_LED[status]} label={marketStatusName(status)} />
            {marketStatusName(status)}
          </li>
        )}
        {halt.state === 'halted' && (
          <li
            className="kc-pv-chip is-halt"
            data-testid="pv-halt"
            title={
              halt.basis === 'source'
                ? t`数据源标记停牌`
                : halt.basis === 'no-trade'
                  ? t`开市以后这只一笔成交也没有，数据源不直接报停牌，按成交额为 0 认`
                  : t`今天的日 K 是零量平价（数据源停牌日给昨收）`
            }
          >
            {t`停牌`}
          </li>
        )}
        {limit && (
          <>
            <li className="kc-pv-chip is-limit is-up" title={t`今日涨停价`}>
              <span>{t`涨停`}</span>
              <b>{formatPrice(limit.up, places)}</b>
            </li>
            <li className="kc-pv-chip is-limit is-down" title={t`今日跌停价`}>
              <span>{t`跌停`}</span>
              <b>{formatPrice(limit.down, places)}</b>
            </li>
          </>
        )}
        {holding && (
          <li
            className="kc-pv-chip is-holding"
            data-testid="pv-holding"
            title={
              locked > 0
                ? t`今天买入的 ${locked.toLocaleString('en-US')} 股 T+1 明天才能卖；挂着的卖单占用的已扣掉`
                : t`挂着的卖单占用的已扣掉`
            }
          >
            <span>{t`持仓`}</span>
            <b>{held}</b>
            <span>{t`可卖`}</span>
            <b>{sellable}</b>
          </li>
        )}
      </ul>
    </header>
  )
}

function IntradaySection({
  feed,
  source,
  symbol,
  instrument,
  quote,
  limit,
  halt,
}: {
  feed: Datafeed
  source: DataSource
  symbol: string
  instrument: Instrument
  quote: Quote24h | null
  limit: { up: number; down: number } | undefined
  halt: Halt
}) {
  const { t } = useLingui()
  const axis = axisOf(instrument, source.now())
  const bars = useIntradayBars(feed, source.id, symbol, axisMinutes(axis) + SLACK)
  const now = source.now()
  const day = localClock(now, axis.timeZone).date
  const series = bars.state === 'ready' ? intradaySeries(bars.bars, instrument, now) : null
  const places = pricePrecision(instrument)
  const range = series ? intradayRange(series.minutes, quote?.prevClose, limit) : null
  const heading = (
    <div className="kc-pv-section-head">
      <h4>{t`分时`}</h4>
      {series && series.minutes.length > 0 && <span className="kc-pv-date">{series.date}</span>}
      <span className="kc-pv-key">
        <i className="is-price" />
        {t`价格`}
        <i className="is-avg" />
        {t`均价`}
      </span>
    </div>
  )
  let body
  if (bars.state === 'loading') body = <ChartSkeleton label={t`正在取分钟线…`} height={INTRADAY_H} />
  else if (bars.state === 'error')
    body = <ChartReason height={INTRADAY_H} title={t`分钟线取不到`} reason={bars.message} />
  else if (!series || series.minutes.length === 0 || !range)
    body = (
      <ChartReason
        height={INTRADAY_H}
        title={halt.state === 'halted' ? t`停牌：今天没有分时` : t`没有分钟线`}
        reason={
          halt.state === 'halted'
            ? t`这只今天停牌，没有分钟线。`
            : t`今天（${day}）没有 1 分钟 K 线（盘前、休市日，或数据源不提供分钟线）`
        }
      />
    )
  else {
    const { base, low, high } = range
    body = (
      <PreviewIntraday
        minutes={series.minutes}
        step={series.step}
        base={base}
        low={low}
        high={high}
        ticks={axisTicks(series.axis)}
        height={INTRADAY_H}
        label={
          base === null
            ? t`${symbolCode(symbol)} ${series.date} 分时`
            : t`${symbolCode(symbol)} ${series.date} 分时，昨收 ${formatPrice(base, places)}`
        }
        format={{
          price: (value) => formatPrice(value, places),
          percent: (value) => (base === null ? '' : formatChange(((value - base) / base) * 100)),
          volume: (value) => formatCompact(value, 'base'),
          time: (time) => localClock(time, series.axis.timeZone).clock,
        }}
        names={{ price: t`价`, avg: t`均`, volume: t`量` }}
      />
    )
  }
  return (
    <section className="kc-pv-section" aria-label={t`分时`} data-testid="pv-intraday" data-state={bars.state}>
      {heading}
      {body}
    </section>
  )
}

function DailySection({
  daily,
  instrument,
  timeZone,
  count,
  onCount,
}: {
  daily: DailyBars
  instrument: Instrument
  timeZone: string
  count: DailyCount
  onCount: (count: DailyCount) => void
}) {
  const { t } = useLingui()
  const places = pricePrecision(instrument)
  const candles = daily.state === 'ready' ? lastDaily(daily.bars, count) : []
  let body
  if (daily.state === 'loading') body = <ChartSkeleton label={t`正在取日 K…`} height={DAILY_H} />
  else if (daily.state === 'error')
    body = <ChartReason height={DAILY_H} title={t`日 K 取不到`} reason={daily.message} />
  else if (candles.length === 0)
    body = (
      <ChartReason
        height={DAILY_H}
        title={t`没有日 K`}
        reason={t`这个数据源没给这只品种的日 K（新股，或源不提供）。`}
      />
    )
  else
    body = (
      <PreviewCandles
        candles={candles}
        height={DAILY_H}
        label={t`最近 ${candles.length} 根日 K`}
        format={{
          price: (value) => formatPrice(value, places),
          percent: (value) => formatChange(value),
          volume: (value) => formatCompact(value, 'base'),
          date: (time) => localClock(time, timeZone).date,
        }}
        names={{ open: t`开`, high: t`高`, low: t`低`, close: t`收`, volume: t`量` }}
      />
    )
  return (
    <section className="kc-pv-section" aria-label={t`日 K`} data-testid="pv-daily" data-state={daily.state}>
      <div className="kc-pv-section-head">
        <h4>{t`日 K`}</h4>
        {candles.length > 0 && candles.length < count && (
          <span className="kc-pv-date">{t`只有 ${candles.length} 根`}</span>
        )}
        <Segmented
          size="sm"
          label={t`日 K 根数`}
          value={String(count)}
          options={DAILY_COUNTS.map((value) => [String(value), t`${value} 根`] as const)}
          onValue={(value) => onCount(Number(value) as DailyCount)}
        />
      </div>
      {body}
    </section>
  )
}

/** 关键统计：今开、最高、最低、昨收、振幅、成交额（行情与最近一根日 K），A 股股票加换手、量比、市值（全市场快照）。取不到的写「—」，悬停写原因。 */
function StatsSection({
  daily,
  today,
  quote,
  instrument,
  cn,
  symbol,
}: {
  daily: DailyBars
  /** 今天的日 K；还没有是 null。 */
  today: Bar | null
  quote: Quote24h | null
  instrument: Instrument
  /** A 股快照；不是 A 股股票是 null（不列那几格）。 */
  cn: CnData | null
  symbol: string
}) {
  const { t } = useLingui()
  const places = pricePrecision(instrument)
  const bar = today ?? undefined
  const prev = quote?.prevClose
  const price = (value: number | undefined) => (value === undefined ? null : formatPrice(value, places))
  const amplitude = bar && prev ? `${(((bar.high - bar.low) / prev) * 100).toFixed(2)}%` : null
  const fields = cn?.byRef.get(symbol)
  const snapshotWhy = cn
    ? fields
      ? undefined
      : (cn.why.snapshot ?? (cn.status === 'loading' ? t`正在取 A 股快照…` : t`A 股快照里没有这只品种`))
    : undefined
  const dailyWhy = daily.state === 'loading' ? t`正在取日 K…` : daily.state === 'error' ? daily.message : undefined
  const barWhy = dailyWhy ?? (today ? undefined : t`还没有今天的日 K（盘前或休市日）`)
  const cells: [string, string | null, string | undefined][] = [
    [t`今开`, price(bar?.open), barWhy],
    [t`最高`, price(bar?.high), barWhy],
    [t`最低`, price(bar?.low), barWhy],
    [t`昨收`, price(prev), t`数据源没给昨收`],
    [t`振幅`, amplitude, barWhy ?? t`数据源没给昨收`],
    [t`成交额`, quote ? formatCompact(quote.quoteVolume, 'base') : null, t`没有行情`],
  ]
  if (cn)
    cells.push(
      [t`换手率`, fields?.turnoverRate == null ? null : `${fields.turnoverRate.toFixed(2)}%`, snapshotWhy],
      [t`量比`, fields?.volumeRatio == null ? null : fields.volumeRatio.toFixed(2), snapshotWhy],
      [t`总市值`, fields?.marketCap == null ? null : formatCompact(fields.marketCap, 'base'), snapshotWhy],
      [t`流通市值`, fields?.floatMarketCap == null ? null : formatCompact(fields.floatMarketCap, 'base'), snapshotWhy],
    )
  return (
    <section className="kc-pv-section" aria-label={t`关键统计`} data-testid="pv-stats">
      <div className="kc-pv-section-head">
        <h4>{t`关键统计`}</h4>
      </div>
      <dl className="kc-pv-stats">
        {cells.map(([name, value, why]) => (
          <div key={name} title={value === null ? why : undefined}>
            <dt>{name}</dt>
            <dd className={value === null ? 'is-missing' : undefined}>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** 绩效（区间涨跌）：1 周到 1 年，口径同品种详情的「绩效」（symbol-details-model 的 performanceOf）。 */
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
    <section className="kc-pv-section" aria-label={t`绩效`} data-testid="pv-performance">
      <div className="kc-pv-section-head">
        <h4>{t`绩效`}</h4>
      </div>
      <dl className="kc-pv-perf">
        {PERIODS.map((period) => {
          const value = result?.[period] ?? null
          return (
            <div key={period}>
              <dt>{names[period]}</dt>
              <dd className={value === null ? 'is-missing' : tone(value)}>
                {value === null ? '—' : formatChange(value)}
              </dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}

/** 财务摘要挑的六项：盈利（ROE、EPS、毛利率、净利率）与增长（营收、净利同比）；全部九项在品种详情与「财务分析」里。 */
const SUMMARY_METRICS = ['roe', 'eps', 'grossMargin', 'netMargin', 'revenueYoy', 'netIncomeParentYoy'] as const

function FinancialsSection({ symbol, source }: { symbol: string; source: DataSource }) {
  const { t } = useLingui()
  const data = useFinancials(symbol, source.now)
  const at = useMemo(() => (data.rows ? financialsAt(data.rows, data.date) : null), [data.rows, data.date])
  const latest = at?.cumulative[0]
  let body
  if (data.reason) body = <p className="kc-pv-note">{data.reason}</p>
  else if (!at) body = <Skeleton label={t`正在取财务报表…`} lines={4} />
  else if (!latest) body = <p className="kc-pv-note">{t`截至 ${data.date} 还没有已公布的财务报告`}</p>
  else {
    const metrics = coreMetrics(at.cumulative, latest)
    body = (
      <>
        <p className="kc-pv-period" data-testid="pv-fin-period">
          <b>{periodName(latest)}</b>
          <span>{t`${latest.announceDate} 公告`}</span>
        </p>
        <dl className="kc-pv-stats">
          {SUMMARY_METRICS.map((id) => {
            const card = METRIC_CARDS.find((item) => item.id === id)!
            const metric = metrics[id]
            const text =
              metric.value === null
                ? '—'
                : card.kind === 'ratio'
                  ? percentText(metric.value, Boolean(card.toned))
                  : numberText(metric.value, { divisor: 1, unit: '' }, { kind: 'perShare' })
            const shade = card.toned ? toneOf(metric.value) : null
            return (
              <div key={id} title={metric.value === null ? reasonText(metric.reason) : card.title()}>
                <dt>{card.label()}</dt>
                <dd className={metric.value === null ? 'is-missing' : shade ? `is-${shade}` : undefined}>{text}</dd>
              </div>
            )
          })}
        </dl>
      </>
    )
  }
  return (
    <section className="kc-pv-section" aria-label={t`财务摘要`} data-testid="pv-financials">
      <div className="kc-pv-section-head">
        <h4>{t`财务摘要`}</h4>
      </div>
      {body}
    </section>
  )
}

function NoFinancials() {
  const { t } = useLingui()
  return (
    <section className="kc-pv-section" aria-label={t`财务摘要`} data-testid="pv-financials">
      <div className="kc-pv-section-head">
        <h4>{t`财务摘要`}</h4>
      </div>
      <p className="kc-pv-note">{t`只有 A 股股票有财务报表，ETF、指数和别的市场都没有这一块`}</p>
    </section>
  )
}

/** 图还没数时的骨架：跟图一样高，翻页时版面不跳。 */
function ChartSkeleton({ label, height }: { label: string; height: number }) {
  return (
    <div className="kc-pv-chart-blank is-loading" style={{ height }}>
      <Skeleton label={label} lines={5} />
    </div>
  )
}

/** 图画不了时：跟图一样高的一块，写为什么。 */
function ChartReason({ title, reason, height }: { title: string; reason: string; height: number }) {
  return (
    <div className="kc-pv-chart-blank" style={{ height }} role="note">
      <p className="kc-pv-blank-title">{title}</p>
      <p className="kc-pv-blank-body">{reason}</p>
    </div>
  )
}
