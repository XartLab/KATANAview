// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// Copyright (c) 2026 Curry。见 LICENSE-katanaui。
// XartLab/KatanaUI 0.8.0（0a7c4963，2026-12-23 读取）packages/react/gallery/usage/
// {TickerTape,SymbolInfo,KeyStats,PerformanceStrip}Usage.tsx 的白板样例。固定报价，不推送变价。
import { KeyStats, PerformanceStrip, SymbolInfo, TickerTape } from '@katana-ui/react/quotes'
import { useState } from 'react'
import { TICKER_ITEMS } from './gallery/usage/TickerTapeUsage'

const DIGITS: Readonly<Record<string, number>> = { EURUSD: 5, BTCUSD: 0 }

function TickerExample() {
  const [picked, setPicked] = useState('')
  return (
    <>
      <TickerTape
        items={TICKER_ITEMS}
        labels={{
          region: '行情跑马灯',
          pause: '暂停滚动',
          resume: '继续滚动',
          trend: (item) => `${item.symbol} 近期走势`,
        }}
        formatPrice={(value, item) =>
          value.toLocaleString('en-US', {
            minimumFractionDigits: DIGITS[item.symbol] ?? 1,
            maximumFractionDigits: DIGITS[item.symbol] ?? 1,
          })
        }
        onSelect={(item) => setPicked(item.symbol)}
      />
      <output>{picked && `已选 ${picked}`}</output>
    </>
  )
}

const dayChangePct = -0.76

export function WaveQuotes({ id }: { id: string }) {
  if (id === 'wave-ticker') return <TickerExample />
  if (id !== 'wave-detail') return null
  return (
    <>
      <SymbolInfo
        symbol="AAA"
        name="Alpha Devices"
        exchange="NASDAQ"
        last={212.4}
        change={-1.62}
        changePct={dayChangePct}
        unit="USD"
        status={{ tone: 'ok', label: '交易中' }}
        ranges={[
          { id: 'day', title: '日内区间', low: 209.8, high: 215.35 },
          { id: '52w', title: '52 周区间', low: 151.2, high: 238.9 },
        ]}
        label="Alpha Devices 行情"
      />
      <KeyStats
        title="关键数据"
        items={[
          { id: 'cap', label: '总市值', value: '3.41T', unit: 'USD', badge: '超大盘' },
          { id: 'pe', label: '市盈率（TTM）', value: '31.20' },
          { id: 'eps', label: '基本每股收益（TTM）', value: '6.57', unit: 'USD' },
          { id: 'beta', label: '贝塔系数（1 年）', value: '—' },
        ]}
      />
      <PerformanceStrip
        label="区间表现"
        defaultValue="1y"
        items={[
          { id: '1d', label: '1 日', change: dayChangePct },
          { id: '1m', label: '1 个月', change: 3.18 },
          { id: '6m', label: '6 个月', change: -4.07 },
          { id: '1y', label: '1 年', change: 27.5 },
          { id: '5y', label: '5 年', change: 312.9 },
        ]}
      />
    </>
  )
}
