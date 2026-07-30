'use client'

// PanelType: 'orderflowchart'
// PANEL_META 建议: orderflowchart: { label: '订单流图', icon: 'blur_linear', w: 8, h: 16, minW: 5, minH: 10 }
// COMMAND_PANELS 建议: OFC: 'orderflowchart'
// 分类: 行情
// quote-bound —— 自研单 canvas 订单流图(clean-room 概念对标 kline-orderbook-chart 商业引擎):
// 订单簿热力背景 + 足迹格(bid|ask/delta) + K线描边 + POC/VWAP/现价线 + 大单气泡 + 十字光标。
// 数据全部来自 kd-feed lanes(footprint/liquidity/tape/quote + OrderflowSummary),面板零 setInterval。
// 交互:滚轮缩放 bar 宽 / 拖拽平移 / 双击复位。

import { useEffect, useRef, useState } from 'react'
import { type Quote } from '@/lib/market-data'
import { inferTick, type OrderBook, type TradePrint } from '@/lib/orderflow-data'
import {
  subscribeFeedStatus,
  subscribeLane,
  subscribeOrderflowSummary,
  type FootprintFrame,
  type LiquidityFrame,
  type QuoteFrame,
  type TapeFrame,
} from '@/lib/kd-feed'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import { OFC_DEFAULT_OPTIONS, OrderflowChartEngine, type OfcOptions, type TelemetrySink } from '@katana/ofc'
import { clearRendererStats, reportRendererStats } from '@/lib/perfTelemetry'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'
import styles from './orderflow-chart.module.css'
import type { PanelSpec } from '@/lib/panel-spec'
import {
  ORDERFLOW_CHART_FIELD_SPECS,
  readOrderflowChartSettings,
} from '@/lib/orderflow-chart-settings'

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** interactionTokens → @katana/ofc OfcOptions 的纯映射——本仓的"手感"唯一真源仍是
 *  interactionTokens,引擎包本身不认识这个概念,所以构造引擎时把 token 现值铺进
 *  options 覆盖包的出厂默认（两者数值目前逐字段相同,迁移前后行为不变）。 */
function ofcOptionsFromTokens(): Partial<OfcOptions> {
  return {
    barWidthMin: INTERACTION_TOKENS.density.barWidthMin,
    barWidthMax: INTERACTION_TOKENS.density.barWidthMax,
    barWidthDefault: INTERACTION_TOKENS.density.barWidthDefault,
    axisWidth: INTERACTION_TOKENS.density.axisWidth,
    axisHeight: INTERACTION_TOKENS.density.axisHeight,
    footprintTextMinBarWidth: INTERACTION_TOKENS.typography.footprintTextMinBarWidth,
    maxTickBubbles: INTERACTION_TOKENS.visibility.maxTickBubbles,
    bubbleMinSize: INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    bubblesPerBar: INTERACTION_TOKENS.visibility.maxBubblesPerBar,
    telemetryLabel: 'orderflowchart',
    emptyText: '等待 kd-feed footprint lane…',

    // issue #ofc-visual-parity：热力持久场 + 大单气泡对数半径新增的选项，凡有对应 token 的
    // 一律从这里映射，interactionTokens 仍是唯一"手感"真源。
    maxHeatmapColumns: INTERACTION_TOKENS.visibility.maxHeatmapColumns,
    heatmapIntensityPercentile: INTERACTION_TOKENS.colorIntensity.heatmapIntensityPercentile,
    heatmapColumnDecay: INTERACTION_TOKENS.colorIntensity.heatmapColumnDecay,
    heatmapAlphaMin: INTERACTION_TOKENS.colorIntensity.heatmapAlphaMin,
    heatmapAlphaMax: INTERACTION_TOKENS.colorIntensity.heatmapAlphaMax,
    bubbleFillAlpha: INTERACTION_TOKENS.colorIntensity.bubbleFillAlpha,
    bubbleStrokeAlpha: INTERACTION_TOKENS.colorIntensity.bubbleStrokeAlpha,

    // 以下八项 interactionTokens.ts 尚未定义对应 token（无处可映射）——显式落包默认值，
    // 而非静默省略，方便日后若真的要挪进 token 时一眼看出缺口（见任务报告）。issue
    // #ofc-visual-parity F1/F2 新增的 bubbleRadiusBarWidthFactor/footprintBackingAlpha/
    // footprintPeakAlpha 同理直接取包默认值。
    heatColumnIntervalMs: OFC_DEFAULT_OPTIONS.heatColumnIntervalMs,
    intensityMode: OFC_DEFAULT_OPTIONS.intensityMode,
    bubbleRadiusMin: OFC_DEFAULT_OPTIONS.bubbleRadiusMin,
    bubbleRadiusMax: OFC_DEFAULT_OPTIONS.bubbleRadiusMax,
    bubbleLabelMinRadius: OFC_DEFAULT_OPTIONS.bubbleLabelMinRadius,
    bubbleRadiusBarWidthFactor: OFC_DEFAULT_OPTIONS.bubbleRadiusBarWidthFactor,
    footprintBackingAlpha: OFC_DEFAULT_OPTIONS.footprintBackingAlpha,
    footprintPeakAlpha: OFC_DEFAULT_OPTIONS.footprintPeakAlpha,
  }
}

/** 转发到宿主既有 lib/perfTelemetry.ts 的遥测适配器——OrderflowDebugPanel 继续展示真实数字 */
const ofcTelemetry: TelemetrySink = {
  report: reportRendererStats,
  clear: clearRendererStats,
}

export function OrderflowChartPanel({
  quote,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  /** 大单气泡阈值 / 每 bar 气泡上限（issue #8），走 PanelInstance.config 随工作区持久化；
   *  未传入时按 interactionTokens 出厂默认处理。 */
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<OrderflowChartEngine | null>(null)
  const barTimeRef = useRef(0)
  const [seq, setSeq] = useState(0)

  // 设置齿轮 + FieldSpecForm 抽屉（复用 issue #19 的通用渲染器，同 footprint.tsx 用法）
  const settings = readOrderflowChartSettings(config)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  function updateSettings(patch: Record<string, boolean | string | number>) {
    onConfigChange?.({ ...(config ?? {}), ...patch })
  }

  // 引擎生命周期
  useEffect(() => {
    const engine = new OrderflowChartEngine(ofcOptionsFromTokens(), ofcTelemetry)
    engineRef.current = engine
    if (canvasRef.current) engine.attach(canvasRef.current)

    const applyTheme = () => {
      const pick: Record<string, string> = {}
      const map: Record<string, string> = {
        up: '--term-up',
        down: '--term-down',
        text: '--term-chart-text',
        grid: '--term-chart-grid',
        bg: '--md-sys-color-surface-container-lowest',
        accent: '--md-sys-color-primary',
      }
      for (const [k, v] of Object.entries(map)) {
        const val = cssVar(v)
        if (val) pick[k] = val
      }
      engine.setTheme(pick)
    }
    applyTheme()
    window.addEventListener('terminal-theme-change', applyTheme)

    return () => {
      window.removeEventListener('terminal-theme-change', applyTheme)
      engine.detach()
      engineRef.current = null
    }
  }, [])

  // 设置变化 → 立即应用到引擎（issue #8：气泡阈值/每 bar 上限，纯 setOptions 调用，无额外节流）
  useEffect(() => {
    engineRef.current?.setOptions({
      bubbleMinSize: settings.largeTradeMinNotional,
      bubblesPerBar: settings.maxBubblesPerBar,
    })
  }, [settings.largeTradeMinNotional, settings.maxBubblesPerBar])

  // kd-feed 订阅（随 symbol 重建）
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const tick = inferTick(quote.price)

    const unsubs = [
      subscribeLane(quote.symbol, 'footprint', (frame) => {
        const f = frame as FootprintFrame
        if (!f.bars.length) return
        barTimeRef.current = f.bars[f.bars.length - 1].time
        engine.setBars(f.bars, tick)
      }),
      subscribeLane(quote.symbol, 'liquidity', (frame) => {
        const f = frame as LiquidityFrame
        if (barTimeRef.current) engine.pushBookSample(f.book as OrderBook, barTimeRef.current)
      }),
      subscribeLane(quote.symbol, 'tape', (frame) => {
        const f = frame as TapeFrame
        if (barTimeRef.current && f.prints.length) {
          engine.pushPrints(f.prints as TradePrint[], barTimeRef.current)
        }
      }),
      subscribeLane(quote.symbol, 'quote', (frame) => {
        engine.setLast((frame as QuoteFrame).price)
      }),
      subscribeOrderflowSummary(quote.symbol, (s) => {
        engine.setVwap(s.vwap)
      }),
      subscribeFeedStatus((s) => setSeq(s.seq)),
    ]
    return () => unsubs.forEach((u) => u())
  }, [quote.symbol, quote.price])

  return (
    <PanelShell
      icon="blur_linear"
      title={`订单流图 · ${quote.symbol}`}
      hint="OFC"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={
        <>
          <span className={`${styles.tag} md-typescale-label-small no-drag`}>
            FIXTURE · kd-feed · SEQ {seq}
          </span>
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="订单流图设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <FieldSpecForm
                schema={ORDERFLOW_CHART_FIELD_SPECS}
                values={settings as unknown as Record<string, boolean | string | number>}
                onChange={updateSettings}
              />
            </SettingsPopover>
          )}
        </>
      }
    >
      <canvas ref={canvasRef} className={styles.canvas} aria-label={`${quote.symbol} 订单流图`} />
      <div className={`${styles.hint} md-typescale-label-small`} aria-hidden="true">
        滚轮缩放 · 拖拽平移 · 双击复位 · 悬停查看足迹/挂单
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const ORDERFLOW_CHART_SPEC: PanelSpec<'orderflowchart'> = {
  type: 'orderflowchart',
  component: OrderflowChartPanel,
  meta: {
    label: '订单流图',
    icon: 'blur_linear',
    w: 8,
    h: 16,
    minW: 5,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['OFC'],
  quoteBound: true,
  multiInstance: true,
  // 非空 settings 数组是 panel-registry.tsx 判断"该面板需要 config/onConfigChange prop"的唯一信号
  // （见 withSettingsProps）；真正渲染走通用 FieldSpecForm（settings-drawer.tsx），非自定义抽屉。
  settings: ORDERFLOW_CHART_FIELD_SPECS,
}
