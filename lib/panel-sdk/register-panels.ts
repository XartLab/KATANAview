// 集中登记 Desk 面板与 GO Bar 命令。在客户端入口调用一次。
import { PanelRegistry } from './registry'
import { CommandRegistry } from '@/lib/commands/command-registry'
import { resolveSymbol } from '@/lib/kd-feed/fixtures'

import { WatchlistPanel } from '@/components/desk/panels/watchlist-panel'
import { MiniChartPanel } from '@/components/desk/panels/mini-chart-panel'
import { TTWorkbenchFrame } from '@/components/desk/panels/tt-workbench-frame'
import { SecurityOverview } from '@/components/desk/panels/security-overview'
import { OrderbookPanel } from '@/components/desk/panels/orderbook-panel'
import { TapePanel } from '@/components/desk/panels/tape-panel'
import { NewsFeedPanel } from '@/components/desk/panels/news-feed-panel'
import { RiskExposurePanel } from '@/components/desk/panels/risk-exposure-panel'
import { SourceStatusPanel } from '@/components/desk/panels/source-status-panel'
import { RunEvidenceCompact } from '@/components/desk/panels/run-evidence-compact'

let done = false

export function registerDeskPanels() {
  if (done) return
  done = true

  PanelRegistry.registerAll([
    { type: 'watchlist', title: '自选列表', icon: 'list', category: 'market', description: '多标的报价监控', component: WatchlistPanel, initialWidth: 260 },
    { type: 'workbench', title: '主图工作台', icon: 'candlestick_chart', category: 'chart', description: '主图表 + 时间框 + 图型', component: TTWorkbenchFrame, followsSymbol: true },
    { type: 'minichart', title: '迷你图', icon: 'show_chart', category: 'chart', description: '紧凑走势图', component: MiniChartPanel, followsSymbol: true, initialHeight: 160 },
    { type: 'overview', title: '证券概览', icon: 'info', category: 'research', description: '关键报价字段', component: SecurityOverview, followsSymbol: true, initialWidth: 260 },
    { type: 'orderbook', title: '盘口 L2', icon: 'view_agenda', category: 'depth', description: '二档深度阶梯', component: OrderbookPanel, followsSymbol: true, initialWidth: 240 },
    { type: 'tape', title: '逐笔成交', icon: 'receipt_long', category: 'depth', description: 'Time & Sales', component: TapePanel, followsSymbol: true, initialWidth: 240 },
    { type: 'news', title: '资讯流', icon: 'feed', category: 'news', description: '实时资讯 + 情绪', component: NewsFeedPanel },
    { type: 'risk', title: '风险敞口', icon: 'account_balance_wallet', category: 'risk', description: '持仓盈亏与敞口', component: RiskExposurePanel },
    { type: 'source', title: '数据源', icon: 'sensors', category: 'ops', description: 'kd-feed 回放状态', component: SourceStatusPanel, initialWidth: 260 },
    { type: 'evidence', title: '运行证据', icon: 'fact_check', category: 'ops', description: '规则运行证据流', component: RunEvidenceCompact, followsSymbol: true },
  ])

  // GO Bar 功能命令：关键字 → 打开面板
  const openCmd = (
    keywords: string[],
    title: string,
    type: string,
    icon: string,
  ) => ({
    keywords,
    title,
    icon,
    run: (ctx: import('@/lib/commands/command-registry').CommandContext, symbol: string | null) => {
      ctx.openPanel(type, symbol ? { symbol } : undefined)
      ctx.emit(`打开面板：${title}${symbol ? ` · ${symbol}` : ''}`, 'ok')
    },
  })

  CommandRegistry.registerAll([
    openCmd(['WL', 'WATCH'], '自选列表', 'watchlist', 'list'),
    openCmd(['GP', 'CHART', 'GRAPH'], '主图工作台', 'workbench', 'candlestick_chart'),
    openCmd(['MC', 'MINI'], '迷你图', 'minichart', 'show_chart'),
    openCmd(['DES', 'INFO', 'OV'], '证券概览', 'overview', 'info'),
    openCmd(['OB', 'DEPTH', 'BOOK'], '盘口 L2', 'orderbook', 'view_agenda'),
    openCmd(['TAPE', 'TS', 'PRINTS'], '逐笔成交', 'tape', 'receipt_long'),
    openCmd(['N', 'NEWS'], '资讯流', 'news', 'feed'),
    openCmd(['RISK', 'PORT', 'PNL'], '风险敞口', 'risk', 'account_balance_wallet'),
    openCmd(['SRC', 'FEED'], '数据源', 'source', 'sensors'),
    openCmd(['EV', 'EVID', 'RUN'], '运行证据', 'evidence', 'fact_check'),
    // 装载 Desk 预设
    {
      keywords: ['GO'],
      title: '装载个股研究工作台',
      icon: 'query_stats',
      run: (ctx, symbol) => {
        if (symbol) ctx.setActiveSymbol(symbol)
        ctx.loadDesk('research')
        ctx.emit(`装载「个股研究」工作台${symbol ? ` · ${symbol}` : ''}`, 'ok')
      },
    },
    {
      keywords: ['DESK', 'LAYOUT'],
      title: '装载盯盘工作台',
      icon: 'grid_view',
      run: (ctx, _symbol, args) => {
        const preset = (args[0] || 'live').toLowerCase()
        ctx.loadDesk(preset === 'research' ? 'research' : 'live')
        ctx.emit(`装载工作台：${preset}`, 'ok')
      },
    },
    {
      keywords: ['SPEED'],
      title: '设置回放速度',
      icon: 'speed',
      run: (ctx, _symbol, args) => {
        const m = Number(args[0])
        if (!Number.isNaN(m)) {
          ctx.setSpeed(m)
          ctx.emit(`回放速度 → ${m}×`, 'ok')
        } else ctx.emit('用法：SPEED <倍率>，如 SPEED 2', 'error')
      },
    },
    {
      keywords: ['HELP', 'H', '?'],
      title: '帮助',
      icon: 'help',
      run: (ctx) => {
        ctx.emit('命令：<代码> 切换标的 · <代码> GO 研究台 · OB/TAPE/GP/WL/NEWS/RISK/SRC/EV 打开面板 · SPEED n 调速', 'info')
      },
    },
  ])

  // 便捷：把 resolveSymbol 暴露给命令上下文构造处使用
  return { resolveSymbol }
}
