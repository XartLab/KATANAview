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
import { OrderflowChartEngine } from '../orderflow-chart/engine'
import styles from './orderflow-chart.module.css'
import type { PanelSpec } from '@/lib/panel-spec'
import {
  ORDERFLOW_CHART_FIELD_SPECS,
  readOrderflowChartSettings,
} from '@/lib/orderflow-chart-settings'

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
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
    const engine = new OrderflowChartEngine()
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
