// SPDX-License-Identifier: AGPL-3.0-only
// 仅白板。合约基价来自 XartLab/KatanaUI v0.8.0 gallery/patterns/order-to-confirmation.tsx
// （MIT，见 LICENSE-katanaui，2026-12-23 读取）。回放时钟与工作台 ReplayBar 共用。
import { useEffect, useState } from 'react'
import { Lcd, Tag } from '@katana-ui/react'
import { ReplayTransport } from '@katana-ui/react/blocks'
import { Sparkline } from '@katana-ui/react/quotes'
import { REPLAY_TICK_MS, replayTime } from '@katanaview/market/wire/clock'
import { MARKET } from './gallery/patterns/order-to-confirmation'
import './wave-replay.css'

const start = Date.UTC(2026, 0, 5, 9, 30)

const step = 5000

// 固定的示例逐笔，记录距开头的秒数和相对基价的价差。间隔不同，跳笔按记录数走。
const ticks = (
  [
    [0, 0],
    [2, 4],
    [6, 3],
    [9, 11],
    [13, 7],
    [16, 8],
    [20, 14],
    [24, 13],
    [27, 16],
    [31, 12],
    [35, 5],
    [37, 7],
    [42, -3],
    [45, -2],
    [47, -6],
    [50, 1],
    [54, 5],
    [59, 3],
    [61, 8],
    [65, 7],
    [68, 13],
    [71, 15],
    [76, 11],
    [80, 19],
    [83, 16],
    [88, 23],
    [90, 21],
    [93, 24],
    [97, 22],
    [100, 27],
    [101, 25],
    [105, 30],
    [108, 27],
    [112, 29],
    [117, 24],
    [121, 16],
    [123, 19],
    [126, 15],
    [129, 18],
    [133, 22],
    [138, 21],
    [141, 25],
    [145, 19],
    [149, 23],
    [154, 26],
    [157, 22],
    [161, 27],
    [166, 28],
    [169, 31],
    [171, 27],
    [175, 32],
    [180, 30],
  ] as const
).map(([second, delta]) => ({ time: start + second * 1000, price: MARKET.last + delta }))
const end = ticks[ticks.length - 1]!.time

const clockText = (time: number) => new Date(time).toISOString().slice(11, 19)

export function WaveReplay({ id }: { id: string }) {
  const [clock, setClock] = useState({ time: start + 100_000, wall: start, step, speed: 1, playing: false })
  const [time, setTime] = useState(clock.time)
  const playing = clock.playing && time < end

  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => setTime(Math.min(end, replayTime(clock, Date.now()))), REPLAY_TICK_MS)
    return () => window.clearInterval(timer)
  }, [clock, playing])

  if (id !== 'next-replay') return null

  function move(target: number, run = false, speed = clock.speed) {
    setTime(target)
    setClock({ time: target, wall: Date.now(), step, speed, playing: run })
  }

  const visible = ticks.filter((tick) => tick.time <= time)
  const last = visible[visible.length - 1]!
  return (
    <div className="wave-replay">
      <div className="wave-replay-head">
        <strong>BTC-USDT 永续</strong>
        <Tag>示例逐笔</Tag>
        <span className="wave-replay-range">09:30–09:33 UTC</span>
        <Lcd inline label="最新价" value={last.price.toFixed(1)} />
        <Lcd inline label="成交时刻" value={clockText(last.time)} />
        <Lcd inline label="笔数" value={`${visible.length} / ${ticks.length}`} />
      </div>
      <Sparkline
        label="回放至当前时刻的逐笔成交价"
        values={visible.map((tick) => tick.price)}
        times={visible.map((tick) => tick.time)}
        domain={[start, end]}
        axis={{ price: 4, time: 1, formatTick: (t) => clockText(t).slice(0, 5) }}
        formatTime={(t) => ({ date: 'UTC', time: clockText(t) })}
        format={(price) => price.toFixed(1)}
        interactive
        lastTag
        emptyText="等待第二笔成交"
      />
      <ReplayTransport
        time={time}
        start={start}
        end={end}
        playing={playing}
        speed={clock.speed}
        speeds={[1, 2, 5, 10]}
        defaultSkipTicks={3}
        onPlay={() => move(time === end ? start : time, true)}
        onPause={() => move(time)}
        onStep={() => move(Math.min(end, time + step))}
        onSpeedChange={(speed) => move(time, playing, speed)}
        onSeek={(target) => move(target)}
        onSkipTicks={(count) => move(ticks[visible.length + count - 1]?.time ?? end)}
        labels={{
          group: '图表回放',
          play: time === end ? '重播' : '播放',
          pause: '暂停',
          step: `步进 ${step / 1000} 秒`,
          speed: '倍速',
          progress: '回放进度',
          time: 'UTC',
          jumpTo: '跳到时刻（UTC）',
          jump: '跳转',
          invalidTime: '请输入 YYYY-MM-DD HH:MM:SS',
          skipTicks: '跳过成交笔数',
          skip: '按笔跳过',
          synced: (n) => `同步中 · ${n} 个面板`,
        }}
      />
    </div>
  )
}
