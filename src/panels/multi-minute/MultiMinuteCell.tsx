// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { QuoteCard } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { DataSource } from '../../connections/sources/sources'
import { MiniIntraday } from '../../ui/MiniIntraday'
import { axisMinutes, axisOf, intradayPoints } from '../kit/market/intraday-axis'
import { CELL_VIEW, cellView } from './multi-minute-model'
import { useIntradayBars } from '../kit/market/use-intraday-bars'

// 一格：名字与代码、现价、涨跌额与涨跌幅，下面是今天的分时线（昨收为基准的虚线）。整格是一个按钮，点了联动组换到这只。
// 头部是 KatanaUI 的报价卡（QuoteCard），分时线放在它的 footer 里（MiniIntraday，应搬去 KatanaUI）。
// 品种目录还没认出这个品种（或数据源断了）时不订阅 K 线，格子里只有代码，数写「—」。

/** 多取的几根（K 线的边界、集合竞价那几根）；起步值，待定（测量票 #2242）。 */
const SLACK = 60

export function MultiMinuteCell({
  symbolRef,
  instrument,
  quote,
  source,
  current,
  onPick,
}: {
  symbolRef: string
  instrument: Instrument | undefined
  quote: Quote24h | null
  source: DataSource | null
  current: boolean
  onPick: (ref: string) => void
}) {
  const { t } = useLingui()
  const usable = source !== null && instrument !== undefined
  const limit = usable ? axisMinutes(axisOf(instrument, source.now())) + SLACK : 0
  const bars = useIntradayBars(usable ? source.feed() : null, source?.id ?? '', symbolRef, limit)
  const series = bars.state === 'ready' && instrument ? intradayPoints(bars.bars, instrument) : null
  const view = cellView(symbolRef, instrument, source === null ? null : quote, series)
  const name = view.name
  return (
    <QuoteCard
      name={view.name}
      symbol={view.code}
      price={view.price}
      {...(view.change === undefined ? {} : { change: view.change })}
      percent={view.percent}
      tone={view.tone}
      onSelect={() => onPick(symbolRef)}
      className={`kc-mm-cell${current ? ' is-current' : ''}`}
      footer={
        <MiniIntraday
          line={view.line}
          baseline={view.baseline}
          tone={view.tone}
          width={CELL_VIEW.width}
          height={CELL_VIEW.height}
          label={
            view.line === ''
              ? bars.state === 'error'
                ? t`${name} 分时：没取到数据`
                : t`${name} 分时：还没有数据`
              : t`${name} 今日分时`
          }
        />
      }
    />
  )
}
