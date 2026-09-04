'use client'

// ReplayControlBar —— 挂 kd-feed 主时钟的回放控制条（issue #18）。
// 播放/暂停/步进/倍速/快进到 seq 全部走 lib/kd-feed.ts 的确定性快进缝，不自建第二个时钟——
// 回放事件因此天然复用同一条 lane 管线，热面板零改动（DOM/Tape/Footprint/Liquidity/Summary
// 该怎么订阅还怎么订阅）。本组件只做：渲染 + 把用户操作转发给 kd-feed 的 replay 挂钟函数。
//
// 显隐：不挂载回放态时完全不渲染（返回 null 前的极简条），点击"进入回放"后才展开完整控件组，
// 避免在日常 fixture 直播场景下占用 SourceStatusBar 旁边的空间。

import { useEffect, useState } from 'react'
import {
  enterReplay,
  exitReplay,
  getFeedStatus,
  pauseReplay,
  playReplay,
  seekReplayToSeq,
  setClockSpeed,
  stepReplay,
  subscribeFeedStatus,
  type FeedStatus,
} from '@/lib/kd-feed'
import { formatReplaySpeed, REPLAY_SPEEDS } from '@/lib/replay-control'

export function ReplayControlBar() {
  const [status, setStatus] = useState<FeedStatus>(() => getFeedStatus())
  const [seekInput, setSeekInput] = useState('')

  useEffect(() => {
    return subscribeFeedStatus(setStatus)
  }, [])

  if (!status.replay) {
    return (
      <button
        type="button"
        className="kd-replay-enter no-drag"
        onClick={() => enterReplay()}
        aria-label="进入回放模式"
        title="进入回放模式：暂停实时 fixture，转为可步进/快进的历史回看"
      >
        <md-icon aria-hidden="true">history</md-icon>
        回放
      </button>
    )
  }

  function handleSeekSubmit() {
    const target = Number(seekInput.trim())
    if (!Number.isFinite(target)) return
    seekReplayToSeq(target)
    setSeekInput('')
  }

  return (
    <div className="kd-replay-bar no-drag" role="group" aria-label="回放控制">
      <span className="kd-replay-badge" aria-hidden="true">REPLAY</span>

      <md-icon-button
        aria-label={status.playing ? '暂停回放' : '播放回放'}
        title={status.playing ? '暂停 (Space)' : '播放 (Space)'}
        onClick={() => (status.playing ? pauseReplay() : playReplay())}
      >
        <md-icon>{status.playing ? 'pause' : 'play_arrow'}</md-icon>
      </md-icon-button>

      <md-icon-button
        aria-label="单步前进"
        title="单步前进一帧"
        disabled={status.playing}
        onClick={() => stepReplay(1)}
      >
        <md-icon>skip_next</md-icon>
      </md-icon-button>

      <div className="kd-replay-speeds" role="group" aria-label="回放倍速">
        {REPLAY_SPEEDS.map((speed) => (
          <button
            key={speed}
            type="button"
            className={`kd-replay-speed-btn${status.clock === speed ? ' is-active' : ''}`}
            aria-pressed={status.clock === speed}
            // setClockSpeed 走 lib/kd-feed.ts 唯一入口——倍速切换与播放/暂停共用同一个 tick 定时器,
            // 不为回放条单独建速率状态；REPLAY_SPEEDS 顶格 8x 由 lib/replay-control.ts 定义。
            onClick={() => setClockSpeed(speed)}
          >
            {formatReplaySpeed(speed)}
          </button>
        ))}
      </div>

      <span className="kd-replay-seq num" aria-label="当前序列号">
        SEQ {status.seq}
      </span>

      <div className="kd-replay-seek">
        <input
          type="number"
          className="kd-replay-seek-input"
          placeholder="快进到 seq…"
          aria-label="快进到指定 seq"
          value={seekInput}
          onChange={(e: { target: { value: string } }) => setSeekInput(e.target.value)}
          onKeyDown={(e: { key: string }) => {
            if (e.key === 'Enter') handleSeekSubmit()
          }}
        />
        <md-icon-button aria-label="确认快进" title="快进到该 seq" onClick={handleSeekSubmit}>
          <md-icon>fast_forward</md-icon>
        </md-icon-button>
      </div>

      <button
        type="button"
        className="kd-replay-exit"
        onClick={() => exitReplay()}
        aria-label="退出回放，恢复实时 fixture"
        title="退出回放：恢复 FIXTURE PLAYBACK 直播"
      >
        <md-icon aria-hidden="true">close</md-icon>
        退出
      </button>
    </div>
  )
}
