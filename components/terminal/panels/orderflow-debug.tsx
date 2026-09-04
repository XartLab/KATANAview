'use client'

// PanelType: 'orderflowdebug'
// PANEL_META 建议: orderflowdebug: { label: '订单流调试', icon: 'bug_report', w: 4, h: 10, minW: 3, minH: 6 }
// COMMAND_PANELS 建议: DEBUG: 'orderflowdebug'
// 分类: 系统
// symbol-free —— OrderflowDebugPanel（issue #10 P0.5 §7 Debug Telemetry）：
// FPS / draw time / object count / active subscriptions / heap hint / dropped frames /
// fixture 回放位置 / renderer 模式，全部读真数字（lib/perfTelemetry.ts 汇总各渲染器的
// getDebugStats() 上报），默认隐藏（不进任何 WORKSPACE_TEMPLATES/orderflowPresets 默认布局），
// dev 模式下可从「面板」菜单/命令行手动打开。验收标准："给数字不给感觉"——本面板不做平滑/美化，
// 直接展示 perfTelemetry 汇总值。

import { useEffect, useState } from 'react'
import { getFeedStatus, subscribeFeedStatus, type FeedStatus } from '@/lib/kd-feed'
import { subscribeRendererStats, type TelemetrySample } from '@/lib/perfTelemetry'
import { PanelShell } from '../panel-shell'
import type { PanelSpec } from '@/lib/panel-spec'

/** dev 模式判定：仅 development 环境暴露（生产构建仍保留面板类型/注册，只是不建议常驻打开） */
export function isDebugPanelDevMode(): boolean {
  // Read the optional runtime process through globalThis so this client panel does
  // not require Node's ambient `process` declaration when type-checked in a
  // browser-only environment.
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: { NODE_ENV?: string } }
  }
  return runtime.process?.env?.NODE_ENV !== 'production'
}

export function OrderflowDebugPanel({ onClose }: { onClose?: () => void }) {
  const [feedStatus, setFeedStatus] = useState<FeedStatus>(() => getFeedStatus())
  const [renderers, setRenderers] = useState<TelemetrySample[]>([])

  useEffect(() => subscribeFeedStatus(setFeedStatus), [])
  useEffect(() => subscribeRendererStats(setRenderers), [])

  const feedRows: { label: string; value: string }[] = [
    { label: 'mode', value: feedStatus.mode },
    { label: 'protocol', value: feedStatus.protocol },
    { label: 'seq（回放位置）', value: String(feedStatus.seq) },
    { label: 'clock（倍速）', value: `${feedStatus.clock.toFixed(2)}x` },
    { label: 'quality', value: feedStatus.quality },
    { label: 'active renderers（活跃渲染器）', value: String(renderers.length) },
  ]

  return (
    <PanelShell
      icon="bug_report"
      title="订单流调试 DEBUG"
      hint={isDebugPanelDevMode() ? 'DEV' : 'PROD'}
      onClose={onClose}
      bodyClassName="kd-debug-body"
    >
      <div className="kd-debug-section">
        <div className="kd-debug-section-title md-typescale-label-small">kd-feed</div>
        <div className="kd-evidence-list">
          {feedRows.map((r) => (
            <div key={r.label} className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">{r.label}</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.value}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="kd-debug-section">
        <div className="kd-debug-section-title md-typescale-label-small">renderers</div>
        {renderers.length === 0 && (
          <div className="kd-debug-empty md-typescale-body-medium">
            当前没有活跃渲染器上报——打开订单流图/足迹图/流动性热力图等面板后这里会出现真实数字
          </div>
        )}
        {renderers.map((r: TelemetrySample) => (
          <div key={r.rendererId} className="kd-debug-renderer">
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">panel（面板）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.panelType}</span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">FPS</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.fps.toFixed(1)}</span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">draw time（绘制耗时）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.lastDrawMs.toFixed(2)} ms</span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">CPU draw（CPU 绘制）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">
                {(r.cpuTimeMs ?? r.lastDrawMs).toFixed(2)} ms
              </span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">GPU pass（GPU 通道）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">
                {r.gpuTimeMs === null || r.gpuTimeMs === undefined ? 'n/a（无 timestamp-query）' : `${r.gpuTimeMs.toFixed(2)} ms`}
              </span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">object count（对象数）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.objectCount}</span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">dropped frames（掉帧）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">{r.droppedFrames}</span>
            </div>
            <div className="kd-evidence-row">
              <span className="kd-evidence-label md-typescale-label-small">heap hint（堆内存参考）</span>
              <span className="kd-evidence-value md-typescale-body-medium num">
                {r.memoryHint === null ? 'n/a（浏览器不支持）' : `${(r.memoryHint / 1_048_576).toFixed(1)} MB`}
              </span>
            </div>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// 默认不进任何工作区模板/preset 的初始面板列表——用户需从「面板」菜单或命令行手动打开。
export const ORDERFLOW_DEBUG_SPEC: PanelSpec<'orderflowdebug'> = {
  type: 'orderflowdebug',
  component: OrderflowDebugPanel,
  meta: {
    label: '订单流调试',
    icon: 'bug_report',
    w: 4,
    h: 10,
    minW: 3,
    minH: 6,
    lane: { tier: 'AUDIT', transport: 'local', mode: 'FIXTURE' },
  },
  commands: ['DEBUG', 'OFDEBUG'],
  quoteBound: false,
  multiInstance: false,
  settings: [],
}
