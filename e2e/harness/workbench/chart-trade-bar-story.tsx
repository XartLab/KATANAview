// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import { TradeBar } from '../../../src/panels/chart/trade-bar/TradeBar'
import type { TradeSide } from '../../../src/panels/chart/trade-bar/trade-bar-contract'
import { MAIN } from './fixtures'
import { answerLater, LAST, TICK } from './trade-fixtures'
import { GatewayControls, type Gateway } from './GatewayControls'
import '../../../src/styles/replay-trading.css'

type Feed = 'book' | 'last' | 'none' | 'offline'

/** 图例下面的快捷买卖条：价从夹具来，点块走模拟网关（接受 / 拒绝、延迟），被拒的原因写在条右边。 */
export function ChartTradeBarStory() {
  const [feed, setFeed] = useState<Feed>('book')
  const [locked, setLocked] = useState(false)
  const [qty, setQty] = useState(0)
  const [gateway, setGateway] = useState<Gateway>({ accept: true, latency: 600 })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [log, setLog] = useState<string[]>([])
  const write = (line: string) => setLog((lines) => [line, ...lines].slice(0, 14))
  const price = (value: number) => formatAxisPrice(value, MAIN.precision)
  const prices =
    feed === 'book'
      ? { sell: price(LAST - TICK), buy: price(LAST + TICK) }
      : feed === 'last'
        ? { sell: price(LAST), buy: price(LAST) }
        : { sell: null, buy: null }
  const blocked = feed === 'offline' ? '未连接本机服务' : feed === 'none' ? '图上还没有价格' : undefined
  const shown = qty > 0 ? String(qty) : '0.001'
  const trade = (side: TradeSide) => {
    if (busy || blocked) return
    setBusy(true)
    write(`${side} ${shown} → 发出`)
    void answerLater(gateway.latency, gateway.accept).then((result) => {
      setBusy(false)
      setNote(result.ok ? null : '网关拒：交易已锁定，只许减仓')
      write(`${side} ${shown} ← ${result.ok ? '成交' : '拒'}`)
    })
  }
  const choice = <T extends string>(value: T, current: T, set: (next: T) => void, label: string) => (
    <button type="button" aria-pressed={value === current} onClick={() => set(value)}>
      {label}
    </button>
  )
  return (
    <div className="kc-wb-row">
      <div>
        <div className="kc-wb-flags">
          {choice<Feed>('book', feed, setFeed, '有盘口')}
          {choice<Feed>('last', feed, setFeed, '只有最新价')}
          {choice<Feed>('none', feed, setFeed, '没有价')}
          {choice<Feed>('offline', feed, setFeed, '未连接')}
          <label>
            <input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} />
            交易锁定
          </label>
        </div>
        <GatewayControls gateway={gateway} onChange={setGateway} />
        <div className="kc-wb-chart-legend">
          <div className="kc-legend" style={{ position: 'static' }}>
            <TradeBar
              label="模拟盘下单"
              prices={prices}
              qty={{
                stored: qty > 0 ? String(qty) : '',
                fallback: '0.001',
                least: '0.001',
                onChange: (value) => {
                  setQty(value)
                  write(`数量 → ${value || '默认'}`)
                },
              }}
              blocked={blocked}
              locked={locked}
              note={note}
              onTrade={trade}
            />
          </div>
        </div>
        <p className="kc-wb-state" aria-live="polite">
          {busy ? '在途：等网关回答' : '空闲'}
        </p>
      </div>
      <pre className="kc-wb-log" aria-label="动作日志">
        {log.join('\n')}
      </pre>
    </div>
  )
}
