'use client'

// 数据源状态：展示 kd-feed 回放状态并提供 速度/质量/播放 控制。
import { useSourceControls, useSourceStatus } from '@/lib/kd-feed/provider'
import { useState } from 'react'
import type { PanelComponentProps } from '@/lib/panel-sdk/types'
import type { SourceQuality } from '@/lib/kd-feed/types'

const SPEEDS = [0.5, 1, 2, 4]
const QUALITIES: { id: SourceQuality; label: string }[] = [
  { id: 'realtime', label: '实时' },
  { id: 'delayed', label: '延迟' },
  { id: 'degraded', label: '降级' },
]

export function SourceStatusPanel(_props: PanelComponentProps) {
  const status = useSourceStatus()
  const controls = useSourceControls()
  const [, force] = useState(0)

  const speed = status?.speed ?? 1
  const quality = status?.quality ?? 'realtime'
  const running = status?.mode === 'fixture-playback'

  const rerender = () => force((v) => v + 1)

  return (
    <div className="dk-body dk-scroll source-status">
      <div className="src-banner">
        <span className={`src-dot ${running ? 'live' : 'paused'}`} />
        <span className="src-mode">FIXTURE PLAYBACK</span>
        <span className="src-sub mono">kd-feed · 确定性回放</span>
      </div>

      <dl className="src-grid">
        <div><dt>SEQ</dt><dd className="mono">{status?.seq ?? 0}</dd></div>
        <div><dt>消息速率</dt><dd className="mono">{status?.msgRate ?? 0}/s</dd></div>
        <div><dt>时延</dt><dd className="mono">{status?.latencyMs ?? 0}ms</dd></div>
        <div><dt>活跃标的</dt><dd className="mono">{status?.symbols.length ?? 0}</dd></div>
        <div><dt>时钟</dt><dd className="mono">{status ? new Date(status.clock).toLocaleTimeString('zh-CN') : '—'}</dd></div>
        <div><dt>在线</dt><dd className="mono">{status?.uptimeSec ?? 0}s</dd></div>
      </dl>

      <div className="src-controls">
        <div className="src-ctrl-row">
          <span className="src-ctrl-label">回放速度</span>
          <div className="seg">
            {SPEEDS.map((s) => (
              <button
                key={s}
                className={`seg-btn ${speed === s ? 'is-on' : ''}`}
                onClick={() => { controls.setSpeed(s); rerender() }}
              >
                {s}×
              </button>
            ))}
          </div>
        </div>
        <div className="src-ctrl-row">
          <span className="src-ctrl-label">数据质量</span>
          <div className="seg">
            {QUALITIES.map((qq) => (
              <button
                key={qq.id}
                className={`seg-btn ${quality === qq.id ? 'is-on' : ''}`}
                onClick={() => { controls.setQuality(qq.id); rerender() }}
              >
                {qq.label}
              </button>
            ))}
          </div>
        </div>
        <div className="src-ctrl-row">
          <span className="src-ctrl-label">回放</span>
          <button
            className="dk-btn"
            onClick={() => { running ? controls.pause() : controls.play(); rerender() }}
          >
            <md-icon>{running ? 'pause' : 'play_arrow'}</md-icon>
            {running ? '暂停' : '播放'}
          </button>
        </div>
      </div>
    </div>
  )
}
