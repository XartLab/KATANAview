// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import type { Datafeed } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { StickyNote } from 'lucide-react'
import { parseSymbolRef, productName } from '@katanaview/market/catalog'
import { tradesRoundTheClock, type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { openSourceIds } from '../../connections/connection'
import { useLiveQuotes } from '../../connections/data-sources'
import { translateText } from '../../i18n/translate-message'
import '../../styles/symbol-details.css'
import { AssetIcon, assetName } from '../../ui/AssetIcon'
import { Badges } from '../../ui/Badges'
import { IconButton } from '../../ui/IconButton'
import { Led } from '../../ui/Led'
import { VenueLogo } from '../../ui/VenueLogo'
import { usePanelHost } from '../kit/host'
import { MARKET_STATUS_LED, marketStatusName, marketStatusTitle, quoteDelayText } from '../kit/market-status'
import { formatCompact } from '@katana-ui/react/quant'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/resolve-symbol'
import { SymbolState } from '../kit/SymbolState'
import type { PanelContext } from '../kit/types'
import { useMarketStatus } from '../kit/use-market-status'
import { formatChange, formatPrice, limitOf } from '../kit/watchlist-model'
import { missingReason } from '../kit/missing-reason'
import { useCnColumns } from '../kit/use-cn-columns'
import type { CnFields } from '../kit/watchlist-model'
import type { DataSource } from '../../connections/source-types'
import { sealOf, type Book } from './symbol-details-model'
import { useDepthBook } from './use-depth'
import {
  PERIODS,
  performanceOf,
  priceChange,
  volumeVersusAverage,
  type Period,
  type VolumeBar,
} from './symbol-details-model'
import { useDailyBars, type DailyBars } from './use-daily-bars'

// 品种详情（#1730）：自选下方的一块，联动组里当前品种的行情摘要。内容和次序照 TradingView 的 Watchlist 下方详情区
// （2026-11-10 读自 cn.tradingview.com，AAPL）：品种头 → 现价与涨跌 → 市场状态 → 成交量对 30 日均量的横条 → 新闻 → 关键统计；
// 绩效格（1 周到 1 年）是我们加的，放在最后。没有数据来源的（新闻、市值、财报）写「未实装」，不画假数据。
// 价和涨跌用自选同一份实时 24 小时行情，所以跟自选同一行一致。

const ASHARE_VENUES = ['XSHG', 'XSHE', 'BJSE']

const sign = (value: number) => (value > 0 ? '+' : '')
const tone = (value: number | null | undefined) =>
  value === null || value === undefined || value === 0 ? 'is-flat' : value > 0 ? 'is-up' : 'is-down'

export function SymbolDetailsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const resolved = useResolvedSymbol(ctx.instance.symbol)
  if (resolved.state !== 'ready')
    return (
      <SymbolState
        ctx={ctx}
        resolved={resolved}
        idle={t`选择一个品种看它的行情摘要`}
        offline={t`品种详情不显示任何数字`}
      />
    )
  return <Details ctx={ctx} resolved={resolved} />
}

function Details({ ctx, resolved }: { ctx: PanelContext; resolved: Extract<ResolvedSymbol, { state: 'ready' }> }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const { symbol, instrument, source, feed } = resolved
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const live = useLiveQuotes([symbol], connections)
  const quote = live.get(symbol) ?? resolved.quote
  const daily = useDailyBars(feed, source.now, source.id, symbol)
  // 回放里的数据源走的是历史，不算市场状态（图例同样）。
  const status = useMarketStatus(instrument, source.replay ? null : source.now)
  const delay = quoteDelayText(instrument.delaySeconds)
  const note = useSelector(host.store, (state) => state.prefs.symbolNotes[symbol])
  // A 股（#2168）：关键统计读全市场快照，加五档与封单、财务两块；别的市场这几块不出现。
  const ashare = ASHARE_VENUES.includes(instrument.venue)
  const cn = useCnColumns({ snapshot: ashare, limitUp: false })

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
      {ashare && (
        <DepthSection
          feed={feed}
          source={source}
          symbol={symbol}
          instrument={instrument}
          quote={quote}
          limit={limitOf(instrument, quote, source.now())}
        />
      )}
      <section className="kc-sd-section is-inline" aria-label={t`新闻`}>
        <h4>{t`新闻`}</h4>
        <p className="kc-sd-empty">
          <span className="kc-sd-tag">{t`未实装`}</span>
          {t`还没有新闻数据源`}
        </p>
      </section>
      {ashare ? (
        <KeyStats fields={cn.byRef.get(symbol)} why={cn.why.snapshot} loading={cn.status === 'loading'} />
      ) : (
        <section className="kc-sd-section is-inline" aria-label={t`关键统计`}>
          <h4>{t`关键统计`}</h4>
          <p className="kc-sd-empty">
            <span className="kc-sd-tag">{t`未实装`}</span>
            {t`市值、财报要基本面数据，还没有数据源`}
          </p>
        </section>
      )}
      {ashare && (
        <section className="kc-sd-section is-inline" aria-label={t`财务`} data-testid="sd-financials">
          <h4>{t`财务`}</h4>
          <p className="kc-sd-empty">
            <span className="kc-sd-tag">{t`未接数据源`}</span>
            {t`财报数据集（报告期对比、按公告日对齐）还没有数据源：来源待实测，必须带公告日`}
          </p>
        </section>
      )}
      <PerformanceSection daily={daily} last={quote?.last ?? null} />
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
        <span className="kc-sd-code">
          <b>{instrument.code}</b>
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
  const digits = { minimumFractionDigits: instrument.precision, maximumFractionDigits: instrument.precision }
  return (
    <div className="kc-sd-quote">
      <span className="kc-sd-price" data-testid="sd-price">
        {formatPrice(quote?.last, instrument.precision)}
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
  const supported = feed.subscribeDepth !== undefined
  const depth = useDepthBook(feed, symbol, supported)
  const [by, setBy] = useState<'qty' | 'amount'>('qty')
  const heading = <h4>{t`五档与封单`}</h4>
  if (!supported) {
    const why = missingReason(source, 'depth')
    return (
      <section className="kc-sd-section" aria-label={t`五档与封单`} data-testid="sd-depth" data-state="unsupported">
        {heading}
        <p className="kc-sd-empty">
          <span className="kc-sd-tag">{t`未接数据源`}</span>
          {t`这个数据源没有五档盘口：在「连接 › A 股数据源」把「五档盘口」指到有盘口的源`}
        </p>
        {why && <p className="kc-sd-empty">{why}</p>}
      </section>
    )
  }
  if (depth.state !== 'ready')
    return (
      <section className="kc-sd-section" aria-label={t`五档与封单`} data-testid="sd-depth" data-state="loading">
        {heading}
        <p className="kc-sd-empty">{t`正在取五档…`}</p>
      </section>
    )
  const { book } = depth
  const seal = quote ? sealOf(quote.last, limit, book, instrument.tickSize) : ({ state: 'none' } as const)
  const precision = instrument.precision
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

function SealLine({
  seal,
  by,
  onBy,
  precision,
  live,
}: {
  seal: ReturnType<typeof sealOf>
  by: 'qty' | 'amount'
  onBy: (next: 'qty' | 'amount') => void
  precision: number
  live: boolean
}) {
  const { t } = useLingui()
  if (seal.state === 'none')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="none">
        {live ? t`没在涨停或跌停价上` : t`盘口没在实时推送，下面的数是最后一次收到的`}
      </p>
    )
  const board = seal.side === 'up' ? t`涨停` : t`跌停`
  if (seal.state === 'unknown')
    return (
      <p className="kc-sd-empty" data-testid="sd-seal" data-seal="unknown">
        {t`现价在${board}价上，盘口里没看到封单：不下结论`}
      </p>
    )
  if (seal.state === 'open') {
    const qty = formatCompact(seal.qty, 'base')
    return (
      <p className="kc-sd-empty is-warn" data-testid="sd-seal" data-seal="open">
        {t`${board}但没封死：${board}价上还有 ${qty} 挂单没清`}
      </p>
    )
  }
  const price = formatPrice(seal.price, precision)
  return (
    <p className="kc-sd-empty" data-testid="sd-seal" data-seal="sealed">
      <b>{t`${board}封死`}</b>
      <button
        type="button"
        className="kc-sd-toggle"
        onClick={() => onBy(by === 'qty' ? 'amount' : 'qty')}
        title={t`切换封单量与封单额`}
      >
        {by === 'qty' ? t`封单量` : t`封单额`}
      </button>
      <span data-testid="sd-seal-value">
        {by === 'qty' ? formatCompact(seal.qty, 'base') : formatCompact(seal.amount, 'base')}
      </span>
      <span>@{price}</span>
    </p>
  )
}
