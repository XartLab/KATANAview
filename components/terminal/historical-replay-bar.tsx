'use client'

// HistoricalReplayBar —— Phase 3.2 历史 Bar 回放控制条。
// 独立于 kd-feed 的 seq 回放（ReplayControlBar）——本条驱动 lib/historical-replay.ts 的会话：
// 拉取**真实历史** klines + aggTrades（经我们自己的 /api/klines、/api/agg-trades 代理端点，浏览器
// 不直连 Binance），按步进/播放/seek 推进游标。图表面板按 quote.symbol 与会话 symbol 匹配后切换为
// 回放窗口数据（见 orderflow-chart.tsx / price-chart.tsx 的 gating），两套时钟互不干扰。
//
// 显隐：无会话时只渲染一个"历史回放"入口按钮，点击展开配置行（symbol/interval/窗口条数 → 加载）；
// 会话激活后展开播放控件（播放/暂停/单步/倍速/seek/退出）；错误态显示 UNAVAILABLE 原因并允许退出重试。

import { useState, useSyncExternalStore } from 'react'
import {
  exitHistoricalReplay,
  getHistoricalReplayState,
  pauseHistoricalReplay,
  playHistoricalReplay,
  seekHistoricalReplayPct,
  setHistoricalReplaySpeed,
  startHistoricalReplay,
  stepHistoricalReplay,
  subscribeHistoricalReplay,
} from '@/lib/historical-replay'
import { REPLAY_INTERVALS, type ReplayInterval } from '@/lib/historical-klines'
import '@/app/historical-replay.css'

const INTERVALS = Object.keys(REPLAY_INTERVALS) as ReplayInterval[]
const WINDOW_PRESETS = [60, 200, 400, 1000]
const SPEEDS: Array<{ label: string; ms: number }> = [
  { label: '1x', ms: 1000 },
  { label: '2x', ms: 500 },
  { label: '4x', ms: 250 },
  { label: '8x', ms: 125 },
]

export function HistoricalReplayBar({ defaultSymbol }: { defaultSymbol: string }) {
  const state = useSyncExternalStore(
    subscribeHistoricalReplay,
    getHistoricalReplayState,
    getHistoricalReplayState,
  )
  const [configuring, setConfiguring] = useState(false)
  const [symbol, setSymbol] = useState(defaultSymbol)
  const [interval, setInterval] = useState<ReplayInterval>('5m')
  const [windowBars, setWindowBars] = useState(200)

  // 无会话时点击展开配置行才预填当前选中标的——不用 effect 跟随，避免 set-state-in-effect
  // 且不覆盖用户正在输入的值；会话激活后输入完全由用户掌握。
  if (state.status === 'idle') {
    return (
      <div className="hr-bar no-drag">
        <button
          type="button"
          className="hr-enter"
          onClick={() => {
            const next = !configuring
            if (next) setSymbol(defaultSymbol) // 展开配置行时预填当前选中标的
            setConfiguring(next)
          }}
          aria-expanded={configuring}
          aria-label="进入历史回放"
          title="进入历史回放：拉取真实历史 klines + aggTrades（经我们自己的 API 代理），可步进/播放"
        >
          <md-icon aria-hidden="true">history_toggle_off</md-icon>
          历史回放
        </button>
        {configuring && (
          <div className="hr-config" role="group" aria-label="历史回放配置">
            <input
              type="text"
              className="hr-symbol"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              placeholder="BTC-USDT"
              aria-label="回放标的"
            />
            <select
              className="hr-interval"
              value={interval}
              onChange={(e) => setInterval(e.target.value as ReplayInterval)}
              aria-label="回放周期"
            >
              {INTERVALS.map((iv) => (
                <option key={iv} value={iv}>
                  {iv}
                </option>
              ))}
            </select>
            <select
              className="hr-bars"
              value={windowBars}
              onChange={(e) => setWindowBars(Number(e.target.value))}
              aria-label="回放窗口条数"
            >
              {WINDOW_PRESETS.map((bars) => (
                <option key={bars} value={bars}>
                  {bars}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="hr-load"
              onClick={() => {
                setConfiguring(false)
                void startHistoricalReplay({ symbol, interval, windowBars })
              }}
            >
              加载
            </button>
          </div>
        )}
      </div>
    )
  }

  const busy = state.status === 'loading'
  const total = state.candles.length
  const pct = total > 1 ? Math.round((Math.max(0, state.cursor) / (total - 1)) * 100) : 0

  return (
    <div className="hr-bar hr-active no-drag" role="group" aria-label="历史回放控制">
      <span className="hr-badge" aria-hidden="true">
        REPLAY · {state.symbol} · {state.interval}
      </span>
      {state.status === 'error' ? (
        <span className="hr-error" role="alert">
          {state.error ?? '回放失败'}
        </span>
      ) : busy ? (
        <span className="hr-status" role="status">
          加载中…
        </span>
      ) : (
        <>
          <md-icon-button
            aria-label={state.status === 'playing' ? '暂停回放' : '播放回放'}
            title={state.status === 'playing' ? '暂停回放' : '播放回放'}
            onClick={() => (state.status === 'playing' ? pauseHistoricalReplay() : playHistoricalReplay())}
          >
            <md-icon>{state.status === 'playing' ? 'pause' : 'play_arrow'}</md-icon>
          </md-icon-button>
          <md-icon-button
            aria-label="单步前进"
            title="单步前进一根 bar"
            disabled={state.status === 'playing'}
            onClick={() => stepHistoricalReplay(1)}
          >
            <md-icon>skip_next</md-icon>
          </md-icon-button>
          <div className="hr-speeds" role="group" aria-label="回放倍速">
            {SPEEDS.map((speed) => (
              <button
                key={speed.ms}
                type="button"
                className={`hr-speed-btn${state.speedMs === speed.ms ? ' is-active' : ''}`}
                aria-pressed={state.speedMs === speed.ms}
                onClick={() => setHistoricalReplaySpeed(speed.ms)}
              >
                {speed.label}
              </button>
            ))}
          </div>
          <input
            type="range"
            className="hr-seek"
            min={0}
            max={100}
            value={pct}
            onChange={(e) => seekHistoricalReplayPct(Number(e.target.value))}
            aria-label="回放进度"
          />
          <span className="hr-seq num" aria-label="回放进度条数">
            {Math.max(0, state.cursor) + 1}/{total}
          </span>
        </>
      )}
      <button
        type="button"
        className="hr-exit"
        onClick={() => {
          exitHistoricalReplay()
          setConfiguring(false)
        }}
        aria-label="退出历史回放"
        title="退出历史回放，恢复实时/fixture 数据"
      >
        <md-icon aria-hidden="true">close</md-icon>
        退出
      </button>
    </div>
  )
}
