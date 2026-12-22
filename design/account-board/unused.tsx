// SPDX-License-Identifier: AGPL-3.0-only
// 演示数据、标签与用法改自 XartLab/KatanaUI v0.8.0（MIT，见 LICENSE-katanaui，2026-12-22 读取）。
// packages/react/gallery/patterns/order-to-confirmation.tsx 与 usage/ 下各同名组件的 *Usage.tsx。
// 只在设计白板上展示组件。不载入模拟网关、真实账户、行情订阅或计时器。
import { createRoot } from 'react-dom/client'
import { DepthChart, OrderBook, OrderTicket, ReplayTransport, TradeTape, type Trade } from '@katana-ui/react/blocks'

import { IntradaySeries, MiniKCardGrid } from '@katana-ui/react/cn'
import { UnderwaterChart } from '@katana-ui/react/quant'
import { Watchlist } from '@katana-ui/react/quotes'
import {
  ACCOUNT,
  BOOK_ASKS,
  BOOK_BIDS,
  BOOK_LABELS,
  DEMO_UNDERWATER,
  INSTRUMENT,
  MARKET,
  TICKET_LABELS,
  duration,
  minuteSeries,
  series,
  tradingClocks,
} from './unused-examples'

declare const taste: { setup(id: string, attach: (root: ShadowRoot) => () => void): void }

// 同一份固定的合约规格和五档报价，深度图、订单簿、成交带与票据可对照。
const book = { bids: BOOK_BIDS, asks: BOOK_ASKS, priceDecimals: 1, sizeDecimals: 2 }
const trades: Trade[] = [0.4, 0.2, -6.5, 1.1, -0.3, -0.7, 0.5, -1.2, 0.6, 2.4, -1.7, 0.1, 0.8, -0.3, -0.2].map(
  (signedSize, i) => ({
    id: i,
    time: Date.UTC(2026, 10, 22, 9, 30, 15 - i),
    price: signedSize > 0 ? MARKET.ask : MARKET.bid,
    size: Math.abs(signedSize),
    side: signedSize > 0 ? 'buy' : 'sell',
  }),
)

const clocks = tradingClocks()
const start = Date.UTC(2026, 0, 5, 9, 30)
const noop = () => undefined

const previews = {
  'unused-depth': (
    <DepthChart
      {...book}
      height="fill"
      labels={{
        chart: '深度图',
        bid: '买盘',
        ask: '卖盘',
        mid: '中间价',
        total: '累计量',
        offset: '距中间价',
        empty: '没有档位',
      }}
    />
  ),
  'unused-book': (
    <OrderBook
      {...book}
      depth={BOOK_BIDS.length}
      last={MARKET.last}
      lastTone="up"
      tickOptions={[0.1, 0.5, 1]}
      labels={BOOK_LABELS}
    />
  ),
  'unused-tape': (
    <TradeTape
      trades={trades}
      priceDecimals={book.priceDecimals}
      sizeDecimals={book.sizeDecimals}
      largeSize={5}
      labels={{
        list: '成交明细',
        columns: { time: '时间', price: '价格', size: '数量' },
        sides: { buy: '主动买', sell: '主动卖' },
        count: (n) => `×${n}`,
        large: '大单',
        empty: '还没有成交',
      }}
    />
  ),
  'unused-ticket': (
    <OrderTicket
      instrument={INSTRUMENT}
      account={ACCOUNT}
      market={MARKET}
      maxLeverage={125}
      defaultLeverage={100}
      marginModes={['isolated', 'cross']}
      defaultAmount="10"
      triggerPriceTypes={['last', 'mark', 'index']}
      labels={TICKET_LABELS}
      locale="zh-CN"
      locked
      lockedReason="示例数据 · 只读，无法下单"
      onSubmit={noop}
    />
  ),
  'unused-intraday': (
    <IntradaySeries
      height={245}
      label="分时涨停家数与炸板率"
      labels={{ previous: (name) => `${name} · 昨日` }}
      series={[
        {
          key: 'up',
          name: '涨停家数',
          points: minuteSeries(clocks, { base: 30, drift: 55, swing: 6, seed: 1 }),
          previous: minuteSeries(clocks, { base: 24, drift: 40, swing: 5, seed: 4 }),
        },
        {
          key: 'rate',
          name: '炸板率',
          axis: 'right',
          points: minuteSeries(clocks, { base: 14, drift: 8, swing: 3, seed: 2, round: 1 }),
          format: (value) => `${value.toFixed(1)}%`,
        },
      ]}
    />
  ),
  'unused-underwater': (
    <UnderwaterChart
      points={DEMO_UNDERWATER}
      title="水下回撤"
      actionLabels={{ group: '图的操作', table: '表格视图', exportCsv: '导出 CSV', fullscreen: '全屏' }}
      tableLabel="回撤表"
      tableHead={['日期', '回撤']}
      label="示例权益距历史最高的回撤"
      height="fill"
      formatTime={(time) => new Date(time).toISOString().slice(0, 10)}
      formatPercent={(value) => `${(value * 100).toFixed(1)}%`}
      formatDuration={duration}
      labels={{
        drawdown: '回撤',
        maxDrawdown: '最大回撤',
        fall: '前高到谷底',
        recovery: '恢复',
        notRecovered: '尚未恢复',
        noDrawdown: '没有回撤',
      }}
    />
  ),
  'unused-replay': (
    <ReplayTransport
      time={start + 3_600_000}
      start={start}
      end={Date.UTC(2026, 0, 5, 15, 0)}
      playing={false}
      speed={2}
      speeds={[1, 2, 5, 10]}
      onPlay={noop}
      onPause={noop}
      onStep={noop}
      onSpeedChange={noop}
      onSeek={noop}
      onSkipTicks={noop}
      labels={{
        group: '回放控制',
        play: '播放',
        pause: '暂停',
        step: '逐根',
        speed: '倍速',
        progress: '回放进度',
        time: '回放时刻',
        jumpTo: '跳到时刻',
        jump: '跳转',
        invalidTime: '时刻格式不对',
        skipTicks: '跳过 tick 数',
        skip: '跳过',
        synced: (n) => `同步中 · ${n} 个面板`,
      }}
    />
  ),
  'unused-mini': (
    <MiniKCardGrid
      movingAverages
      volume
      columns={4}
      items={[
        { code: '600101', name: '示例甲', candles: series(12, 0.3), hitTime: '24' },
        { code: '600102', name: '示例乙', candles: series(29, -0.3) },
        { code: '000103', name: '示例丙', candles: series(21, 0.06) },
        { code: '000104', name: '示例丁', candles: series(19, -0.08) },
      ]}
      labels={{
        region: '选股结果',
        card: (name, code, change, price, emptyText) =>
          [name, code, emptyText, price, change].filter(Boolean).join(' '),
        chart: (count) => `最近 ${count} 根 K 线`,
        noCandles: '暂无 K 线',
        empty: '暂无结果',
        unavailable: '暂无数据',
      }}
    />
  ),
  'unused-watch': (
    <Watchlist
      locale="zh-CN"
      rows={[
        {
          id: 'a',
          symbol: 'AAA',
          name: '示例甲',
          last: 212.4,
          change: 1.77,
          changePct: 0.84,
          flagged: true,
          volume: 42_800_000,
        },
        { id: 'b', symbol: 'BRV', name: '示例乙', last: 1044.1, change: -24.7, changePct: -2.31, volume: 2_950_000 },
        { id: 'c', symbol: 'CHL', name: '示例丙', last: 418.77, change: 4.64, changePct: 1.12, volume: 835_490 },
      ]}
      labels={{
        columns: { symbol: '品种', last: '最新价', chg: '涨跌', chgPct: '涨跌幅', vol: '成交量' },
        list: '自选行情',
        empty: '暂无品种',
        flag: (row) => `标记 ${row.symbol}`,
      }}
    />
  ),
}

export function setupUnused() {
  for (const [id, preview] of Object.entries(previews)) {
    taste.setup(id, (root) => {
      const slot = document.createElement('slot')
      root.append(slot)
      const mount = document.createElement('div')
      mount.className = 'kc-app'
      mount.inert = true
      mount.style.padding = 'var(--inset-x)'
      mount.style.justifyContent = 'center'
      root.host.append(mount)
      const app = createRoot(mount)
      app.render(preview)
      return () => {
        app.unmount()
        mount.remove()
        slot.remove()
      }
    })
  }
}
