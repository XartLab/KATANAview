// SPDX-License-Identifier: AGPL-3.0-only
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
import { formatChange, formatPrice } from '../kit/watchlist-model'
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
      <section className="kc-sd-section is-inline" aria-label={t`新闻`}>
        <h4>{t`新闻`}</h4>
        <p className="kc-sd-empty">
          <span className="kc-sd-tag">{t`未实装`}</span>
          {t`还没有新闻数据源`}
        </p>
      </section>
      <section className="kc-sd-section is-inline" aria-label={t`关键统计`}>
        <h4>{t`关键统计`}</h4>
        <p className="kc-sd-empty">
          <span className="kc-sd-tag">{t`未实装`}</span>
          {t`市值、财报要基本面数据，还没有数据源`}
        </p>
      </section>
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
