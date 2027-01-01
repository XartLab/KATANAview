// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { IntradaySeries, MiniKline } from '@katana-ui/react/cn'
import type { Bar } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode, useLayoutEffect, useRef } from 'react'
import { loadCardBars } from '../../analysis/adapters/RpsHoverCard'
import { StockLogo } from '../../analysis/adapters/StockLogo'
import { StockMark, ThemeIcon } from '../../analysis/adapters/ThemeIcon'
import { useRailMotion } from '../../ui/board-motion'
import { cnLabelsFor } from '../../analysis/adapters/cn-labels'
import { cnAmountText } from '../../analysis/format'
import { beijingDate, barsUpTo, cardCandles } from '../../analysis/rps-card'
import {
  barPoints,
  indexFor,
  intradayPoints,
  peersOf,
  reasonsOf,
  industryPeers,
  tradeFacts,
  sealFacts,
  type DefaultStock,
  type SealFacts,
} from '../../analysis/stock-rail-model'
import { sameTheme } from '@katanaview/market/cn-themes'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { gapTexts, moveOf, namedPools } from './theme-text'
import { useBoardDataset } from './use-board-dataset'
import type { BoardThemes } from './use-theme-focus'
import { useLasting } from './tile-status'

// 看板右边的股票栏（#3124）：点了哪只票，这里换成它的日 K、分时、封板、涨停原因和同题材。取不到的写缺什么，不画样本。

/** 分时图的高（像素）：两条线叠着看得开，又能让下面的封板不用滚就看见；起步值，照 1366×768 下看的图定。 */
const MINUTE_HEIGHT = 96
const NO_PARAMS = {}

type Bars =
  | { status: 'loading' }
  | { status: 'failed'; why: 'source' | 'error' }
  | { status: 'ready'; daily: readonly Bar[]; minutes: readonly Bar[] }

function useBars(symbol: string, date: string | null, refresh: number | undefined): Bars {
  const connections = useSelector(usePanelHost().store, (state) => openSourceIds(state.prefs.connections))
  const service = useServiceSources()
  const source = useMemo(
    () => sourceFor(symbol, connections),
    // service：本机服务的数据源清单到了要重找。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [symbol, connections, service],
  )
  const key = `${source?.id ?? ''} ${symbol} ${date ?? ''}`
  const [loaded, setLoaded] = useState<{ key: string; bars: Bars } | null>(null)
  useEffect(() => {
    if (!source) return
    let live = true
    loadCardBars(source, symbol, date).then(
      (bars) => live && setLoaded({ key, bars: { status: 'ready', ...bars } }),
      () => live && setLoaded({ key, bars: { status: 'failed', why: 'error' } }),
    )
    return () => {
      live = false
    }
  }, [source, symbol, date, key, refresh])
  if (!source) return { status: 'failed', why: 'source' }
  return loaded?.key === key ? loaded.bars : { status: 'loading' }
}

const beijingClock = (time: number): string => new Date(time + 8 * 3_600_000).toISOString().slice(11, 19)

type Shown = { symbol: string; date: string }

/** 换股票时上一只最多留多久（毫秒）。 */
const HOLD_MS = 600

/** 换了股票、新的还没到：上一只留着不换。换了日期不留，别的日子的数不顶着新日期画。 */
export const keepsOld = (held: Shown | null, now: Shown, arrived: boolean): boolean =>
  !arrived && held !== null && held.date === now.date && held.symbol !== now.symbol

export function StockRail({
  symbol,
  suggested,
  themes,
  tradeDate,
  overlay,
  onStock,
  onTheme,
  onClose,
}: {
  symbol: string
  themes: BoardThemes
  /** 工具条上选的交易日；没选是空串，看最近一天。 */
  tradeDate: string
  /** 没点过票、自己带出来的：为什么是它；点过的是 null。 */
  suggested: DefaultStock | null
  /** 盖在格子上（窗口窄），还是把格子推窄。 */
  overlay: boolean
  onStock: (symbol: string) => void
  onTheme: (name: string) => void
  onClose: () => void
}) {
  const { t, i18n } = useLingui()
  const { day, tables, tencent, board, focus } = themes
  const own = useMemo(() => ({ symbol }), [symbol])
  const minutes = useBoardDataset('cn.intraday', own)
  const indices = useBoardDataset('cn.intraday', NO_PARAMS)
  const refresh =
    minutes.status === 'ready' && (!tradeDate || tradeDate === beijingDate(minutes.asOf)) ? minutes.asOf : undefined
  const bars = useBars(symbol, tradeDate || null, refresh)
  const peers = useMemo(() => peersOf(symbol, tables, [tencent, board], focus), [symbol, tables, tencent, board, focus])
  const reasons = useMemo(() => reasonsOf(symbol, tables), [symbol, tables])
  const facts = useMemo(() => sealFacts(symbol, tables.pools), [symbol, tables])
  const trade = useMemo(() => tradeFacts(symbol, tables.pools), [symbol, tables])
  // 题材里只有它一只时，列同行业里当天和前一天涨停、炸板、跌停的。
  const alike = useMemo(
    () => (peers && peers.list.length > 0 ? null : industryPeers(symbol, tables.pools)),
    [peers, symbol, tables],
  )
  const picked = focus.status === 'none' ? '' : focus.name
  // 没取到的各段正文里写了原因，这里补「缺几只」「停在几点」。
  const gaps = (...list: Parameters<typeof gapTexts>[0]) =>
    gapTexts(list.filter(([, table]) => table.status === 'ready')).map((text) => <Lack key={text}>{text}</Lack>)

  // 名字：几张表里有它就用，没有写代码。
  const named = [minutes, tables.today, ...tables.pools, tables.previous, tencent, board]
    .flatMap((table) => (table.status === 'ready' ? [table.rows.find((row) => row.symbol === symbol)?.name] : []))
    .find((name) => typeof name === 'string' && name !== '')
  const name = typeof named === 'string' ? named : symbol

  const live = day && minutes.status === 'ready' ? intradayPoints(minutes.rows, symbol, day) : []
  const past = day && live.length === 0 && bars.status === 'ready' ? barPoints(bars.minutes, bars.daily, day) : []
  const points = live.length > 0 ? live : past
  const index = indexFor(symbol)
  const against = day && indices.status === 'ready' ? intradayPoints(indices.rows, index, day) : []
  const found = indices.status === 'ready' ? indices.rows.find((row) => row.symbol === index)?.name : undefined
  const indexName = typeof found === 'string' ? found : index
  const percent = (value: number) => moveOf(value).text
  const last = points.filter((point) => point.value !== null).at(-1)?.value ?? null
  const move = moveOf(last)

  const candles = bars.status === 'ready' ? cardCandles(barsUpTo(bars.daily, day)) : []
  const barsWhy =
    bars.status === 'loading'
      ? t`正在读取`
      : bars.status === 'failed'
        ? bars.why === 'source'
          ? t`没有连接提供这只票的 K 线`
          : t`这只票的 K 线没取到`
        : null

  const rail = useRef<HTMLElement>(null)
  useRailMotion(rail, symbol)
  const aside = (
    <aside ref={rail} className={`kc-stock-rail${overlay ? ' is-overlay' : ''}`} aria-label={t`股票栏：${name}`}>
      <header className="kc-stock-rail-head" key={`head ${symbol}`}>
        <span className="kc-stock-rail-logo">
          <StockLogo symbol={symbol} size={20} />
        </span>
        <b className="kc-stock-rail-name">{name}</b>
        <span className="kc-stock-rail-code">{symbol.slice(0, 6)}</span>
        {last !== null && <span className={`kc-stock-rail-move is-${move.tone}`}>{move.text}</span>}
        <button type="button" className="kc-board-ctl" aria-label={t`关闭股票栏`} onClick={onClose}>
          <X aria-hidden="true" />
        </button>
      </header>
      {suggested && (
        <p className="kc-stock-rail-why">
          <b>{suggested.theme ? t`「${suggested.theme}」里最高板` : t`当天最高板`}</b>
          {suggested.ties > 1
            ? t`${suggested.streak} 板的有 ${suggested.ties} 只，这只封得最早`
            : t`${suggested.streak} 板，只有它一只`}
        </p>
      )}
      {overlay && (
        <p className="kc-stock-rail-over">
          {t`窗口窄，这一栏盖住了右边的格子`}
          <Button size="sm" onClick={onClose}>{t`收起这一栏`}</Button>
        </p>
      )}
      <div className="kc-stock-rail-body" key={`body ${symbol}`}>
        <Part title={candles.length > 0 ? t`日 K · 近 ${candles.length} 根` : t`日 K`}>
          {candles.length > 0 ? (
            <div className="kc-stock-rail-k">
              <MiniKline candles={candles} movingAverages volume inline labels={cnLabelsFor(i18n.locale).miniK} />
            </div>
          ) : (
            <Lack>{barsWhy ?? t`这一天和之前都没有日 K`}</Lack>
          )}
        </Part>
        <Part title={day ? t`分时 · ${day}` : t`分时`}>
          {points.length > 0 ? (
            <>
              <IntradaySeries
                label={t`${name} 的分时，跟${indexName}比`}
                height={MINUTE_HEIGHT}
                series={[
                  { key: 'stock', name, points, format: percent },
                  ...(against.length > 0 ? [{ key: 'index', name: indexName, points: against, format: percent }] : []),
                ]}
                labels={{ empty: t`没有分时`, missing: '—', plotAria: (label, latest) => t`${label}。${latest}` }}
              />
              {against.length === 0 && (
                <Lack>
                  {indices.status === 'loading' ? (
                    <Skeleton shape="inline" label={t`正在读取指数`} />
                  ) : indices.status === 'failed' ? (
                    t`指数没取到：${indices.reason}`
                  ) : (
                    t`这一天的指数分时没有（只有最近一个交易日的）`
                  )}
                </Lack>
              )}
            </>
          ) : (
            <Lack>
              {minutes.status === 'loading' || bars.status === 'loading' ? (
                <Skeleton shape="inline" label={t`正在读取`} />
              ) : minutes.status === 'failed' ? (
                t`分时没取到：${minutes.reason}`
              ) : (
                t`这一天的分时没有（1 分钟线只留最近几天的）`
              )}
            </Lack>
          )}
          {gaps([t`分时`, minutes], [t`指数分时`, indices])}
        </Part>
        <Part title={t`封板`}>
          {'pending' in facts ? (
            <Lack>
              {facts.pending.status === 'failed' ? (
                t`股票池没取到：${typeof facts.pending.reason === 'string' ? facts.pending.reason : ''}`
              ) : (
                <Skeleton shape="inline" label={t`正在读取`} />
              )}
            </Lack>
          ) : (
            <Seal facts={facts} />
          )}
          {gaps(...namedPools(tables.pools))}
        </Part>
        <Part title={reasons.old ? t`涨停原因 · 前一个交易日的` : t`涨停原因`}>
          {reasons.themes.length > 0 ? (
            <div className="kc-stock-rail-themes">
              {reasons.themes.map((theme) => {
                const on = sameTheme(theme, picked)
                return (
                  <button
                    key={theme}
                    type="button"
                    className="kc-marked"
                    aria-pressed={on}
                    onClick={() => onTheme(on ? '' : theme)}
                  >
                    <ThemeIcon name={theme} size={13} />
                    {theme}
                  </button>
                )
              })}
            </div>
          ) : (
            <Lack>
              {tables.today.status === 'failed' ? (
                t`涨停原因没取到：${tables.today.reason}`
              ) : tables.today.status === 'loading' || tables.previous.status === 'loading' ? (
                <Skeleton shape="inline" label={t`正在读取`} />
              ) : tables.previous.status === 'failed' ? (
                t`当天没有涨停；前一个交易日的没取到`
              ) : (
                t`当天和前一个交易日都没有涨停，没有原因可写`
              )}
            </Lack>
          )}
          {gaps([t`涨停原因`, tables.today], [t`前一个交易日的涨停原因`, tables.previous])}
        </Part>
        {trade && (
          <Part title={t`成交`}>
            <dl className="kc-stock-rail-facts">
              <Fact label={t`行业`} value={trade.industry} />
              <Fact label={t`成交额`} value={trade.amount === null ? null : cnAmountText(trade.amount)} />
              <Fact label={t`换手`} value={trade.turnover === null ? null : `${trade.turnover.toFixed(1)}%`} />
              <Fact label={t`流通市值`} value={trade.float === null ? null : cnAmountText(trade.float)} />
            </dl>
          </Part>
        )}
        <Part
          title={
            alike
              ? t`同行业「${alike.theme}」· 另外 ${alike.list.length} 只`
              : peers
                ? t`同题材「${peers.theme}」· 另外 ${peers.list.length} 只`
                : t`同题材`
          }
        >
          {(alike ?? peers)?.list.length ? (
            <ul className="kc-stock-rail-peers">
              {(alike ?? peers)!.list.map((peer) => {
                const own = moveOf(peer.change)
                return (
                  <li key={peer.symbol}>
                    <button type="button" onClick={() => onStock(peer.symbol)}>
                      <StockMark symbol={peer.symbol} theme={alike ? null : peers?.theme} />
                      <span className="kc-stock-rail-peer">{peer.name}</span>
                      <span className="kc-stock-rail-code">{peer.symbol.slice(0, 6)}</span>
                      <span
                        className={`kc-stock-rail-move is-${own.tone}`}
                        title={peer.change === null ? t`没有当天的涨跌幅` : undefined}
                      >
                        {peer.change === null ? t`未知` : own.text}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <Lack>
              {peers ? t`当天和前一个交易日涨停过的票里，只有它是这个题材` : t`没有涨停原因，认不出它是哪个题材`}
            </Lack>
          )}
          {gaps([t`腾讯板块成分`, tencent], [t`新浪板块成分`, board])}
        </Part>
      </div>
    </aside>
  )
  // 换股票时旧的留着，新的分时和 K 线到了整栏一次换上（淡入）；连点只认最后一只。
  const arrived = minutes.status !== 'loading' && bars.status !== 'loading'
  const [held, setHeld] = useState<(Shown & { aside: ReactNode }) | null>(null)
  const latest = useRef(aside)
  useLayoutEffect(() => {
    latest.current = aside
  })
  // 到了以后数再刷新，留着的那份跟着换。
  const drawnMinutes = minutes.status === 'ready' ? minutes.rows : null
  const drawnBars = bars.status === 'ready' ? bars.minutes : null
  useLayoutEffect(() => {
    if (arrived) setHeld({ symbol, date: tradeDate, aside: latest.current })
  }, [arrived, symbol, tradeDate, drawnMinutes, drawnBars])
  // 取数慢时不能一直顶着上一只的价格：最多留 HOLD_MS，再久就换成新的（写着取数中）。
  const holding = keepsOld(held, { symbol, date: tradeDate }, arrived)
  const overdue = useLasting(holding ? symbol : null, HOLD_MS)
  return holding && !overdue ? held?.aside : aside
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="kc-stock-rail-part">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

const Lack = ({ children }: { children: ReactNode }) => <p className="kc-stock-rail-lack">{children}</p>

const Fact = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <dt>{label}</dt>
    <dd>{value ?? '—'}</dd>
  </div>
)

/** 封单、首封、开板、几板：没有的写「—」，下面一句说为什么没有。 */
function Seal({ facts }: { facts: SealFacts }) {
  const { t } = useLingui()
  if (facts.state === 'none') return <Lack>{t`当天没有涨停、炸板、跌停，前一个交易日也没有涨停，没有封单可写`}</Lack>
  const { streak, window, sealAmount, firstSealedAt, opens, state } = facts
  const down = state === 'limitDown'
  const boards =
    streak === null
      ? null
      : down
        ? t`连 ${streak} 个跌停`
        : state === 'missed'
          ? t`昨天 ${streak} 板`
          : streak === 1
            ? t`首板`
            : t`${streak} 连板`
  const items: [string, string | null][] = [
    [t`几板`, boards],
    ...(window ? [[t`几天几板`, t`${window.days} 天 ${window.boards} 板`] as [string, string]] : []),
    [down ? t`跌停封单` : t`封单`, sealAmount === null ? null : cnAmountText(sealAmount)],
    [t`首封`, firstSealedAt === null ? null : beijingClock(firstSealedAt)],
    [t`开板`, opens === null ? null : t`${opens} 次`],
  ]
  const why = {
    sealed: items.some(([, value]) => value === null) ? t`写「—」的，数据源没给` : null,
    broken: t`炸板了，没有封单；炸板池不给几板`,
    limitDown: t`跌停的票，数据源不给首封`,
    missed: t`昨天涨停，今天没封过板，没有封单、首封、开板`,
  }[state]
  return (
    <>
      <dl className="kc-stock-rail-facts">
        {items.map(([label, value]) => (
          <Fact key={label} label={label} value={value} />
        ))}
      </dl>
      {why && <Lack>{why}</Lack>}
    </>
  )
}
