'use client'

import { useEffect, useState } from 'react'
import { useKdFeed, useSourceStatus } from '@/lib/kd-feed/provider'
import type { SourceQuality } from '@/lib/kd-feed/types'

const SPEEDS = [0.5, 1, 2, 4] as const
const QUALITIES: SourceQuality[] = ['realtime', 'delayed', 'degraded']

const QUALITY_LABEL: Record<SourceQuality, string> = {
  realtime: 'REALTIME',
  delayed: 'DELAYED',
  degraded: 'DEGRADED',
}

/**
 * 底部状态栏 — 数据源真相层。
 * 明确标注 FIXTURE PLAYBACK，暴露 seq / speed / quality / msgRate，
 * 让"数据从哪来、走到第几帧"始终可见可控。
 */
export function StatusBar() {
  const { source } = useKdFeed()
  const status = useSourceStatus()
  const [clock, setClock] = useState('')
  const [running, setRunning] = useState(true)

  useEffect(() => {
    // UI 时钟（展示驱动，与数据回放解耦）
    const id = setInterval(() => {
      setClock(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
    }, 1000)
    return () => clearInterval(id)
  }, [])

  function togglePlay() {
    if (running) source.stop()
    else source.start()
    setRunning(!running)
  }

  const speed = status?.speed ?? 1
  const quality = status?.quality ?? 'realtime'
  const seq = status?.seq ?? 0
  const mode = status?.mode ?? 'fixture-playback'
  const msgRate = status?.msgRate ?? 0
  const latency = status?.latencyMs ?? 0

  return (
    <footer className="desk-status-bar" aria-label="数据源状态栏">
      <span className={`sb-source sb-source-${mode}`}>
        <span className="sb-dot" aria-hidden="true" />
        {mode === 'live' ? 'LIVE FEED' : mode === 'paused' ? 'PAUSED' : 'FIXTURE PLAYBACK'}
      </span>

      <span className="sb-sep" aria-hidden="true" />

      <span className="sb-item" title="全局序列号（可复现帧游标）">
        <span className="sb-key">SEQ</span>
        <span className="sb-val sb-seq mono">{seq.toLocaleString()}</span>
      </span>

      <span className="sb-item" title="消息速率">
        <span className="sb-key">RATE</span>
        <span className="sb-val mono">{msgRate}/s</span>
      </span>

      <span className="sb-item" title="模拟时延">
        <span className="sb-key">LAT</span>
        <span className="sb-val mono">{latency}ms</span>
      </span>

      <span className="sb-sep" aria-hidden="true" />

      <button
        className="sb-btn"
        onClick={togglePlay}
        aria-label={running ? '暂停回放' : '继续回放'}
      >
        <md-icon aria-hidden="true">{running ? 'pause' : 'play_arrow'}</md-icon>
        {running ? 'PAUSE' : 'PLAY'}
      </button>

      <span className="sb-item" title="回放速度">
        <span className="sb-key">SPD</span>
        <span className="sb-chips">
          {SPEEDS.map((s) => (
            <button
              key={s}
              className={`sb-chip ${speed === s ? 'is-active' : ''}`}
              onClick={() => source.setSpeed(s)}
            >
              {s}x
            </button>
          ))}
        </span>
      </span>

      <span className="sb-sep" aria-hidden="true" />

      <span className="sb-item" title="数据质量">
        <span className="sb-key">QUAL</span>
        <span className="sb-chips">
          {QUALITIES.map((q) => (
            <button
              key={q}
              className={`sb-chip sb-qual-${q} ${quality === q ? 'is-active' : ''}`}
              onClick={() => source.setQuality(q)}
            >
              {QUALITY_LABEL[q]}
            </button>
          ))}
        </span>
      </span>

      <span className="sb-spacer" />

      <span className="sb-item sb-clock" aria-live="off">
        <md-icon aria-hidden="true">schedule</md-icon>
        <span className="mono">{clock}</span>
      </span>
    </footer>
  )
}
