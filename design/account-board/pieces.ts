// SPDX-License-Identifier: AGPL-3.0-only
import { katanaUIVersion } from './board-version'
import { compareGroup, compareTickets, tradeFlows } from './TradeExamples'
import { TRADE_PARTS } from './TradingParts'
import { waveGroups } from './wave'
import { previewGroup, previewGroups, previewPieces } from './workspace-previews'
import { CATALOG_ITEMS } from '../../src/panels/catalog'
import { isBuilt } from '../../src/panels/registry'

type Piece = readonly [string, string, number, number, number, number]
const main: Piece[] = [
  ['account-plan', '账户 · 模拟盘', 920, 330, 0, 0],
  ['watch-plan', '自选', 740, 330, 976, 0],
  ['acct-drawdown', '已平权益回撤', 708, 330, 1772, 0],
  ['acct-equity', '账户权益', 920, 176, 0, 414],
  ['acct-limits', '风险管理', 740, 176, 976, 414],
  ['positions-now', '仓位', 920, 216, 0, 674],
  ['orders-now', '当前委托', 740, 216, 976, 674],
  ['fills-now', '成交', 708, 476, 1772, 414],
]
const replay: Piece[] = [
  ['quant-equity', '回测权益与回撤 · 示例', 900, 360, 0, 0],
  ['quant-distribution', '收益分布 · 示例', 710, 360, 960, 0],
  ['quant-calendar', '盈亏日历 · 示例', 710, 340, 960, 480],
  ['unused-replay', '回放控制 · 示例', 900, 340, 0, 480],
  ['unused-underwater', '水下回撤 · 示例', 900, 370, 0, 940],
  ['backtest', '策略回测', 710, 370, 960, 940],
]
const watching: Piece[] = [
  ['watch-plan', '自选', 596, 842, 0, 0],
  ['multiMinute', '多股分时', 822, 370, 652, 0],
  ['watchlist', '多股迷你 K 线', 822, 370, 1530, 0],
  ['watchlist-risk', '波动与回撤', 822, 370, 652, 472],
  ['watchlist-scatter', '强弱象限', 822, 370, 1530, 472],
  ['tickerTape', '跑马灯', 2352, 100, 0, 948],
]
const book: Piece[] = [
  ['chart', '图表', 770, 690, 0, 0],
  ['orderBook', '订单簿 · Delta · DOM', 454, 690, 828, 0],
  ['library-ticket', 'KatanaUI · OrderTicket 原例', 410, 690, 1340, 0],
  ['depthChart', '深度图', 770, 434, 0, 820],
  ['unused-book', '五档订单簿 · 示例', 454, 434, 828, 820],
  ['unused-tape', '逐笔成交 · 示例', 410, 434, 1340, 820],
]
// OpenMarket 图表 YxUvClo7，2026-12-23 在 1336px 的视口实测三列 738 / 281 / 317。
// 放大到下单面板能完整显示的宽度，并为画布拖动柄留出空间。
const marketLayout = 'OpenMarket 布局'
const dock = '自由工作区'
const journey = '交易工作流'
// 画布 Fit 会在四周各留 56px 并为标题留一行。单独预览则用实际窗口尺寸。
const deskWidth = Math.max(1160, window.innerWidth - 112)
const deskHeight = Math.max(780, window.innerHeight - 144)
// 两列分别给持仓和开平价差，两行各留一个原生白板标题与拖动间距。
const studyWidth = Math.max(510, Math.floor((window.innerWidth - 148) / 2))
const studyHeight = Math.max(304, Math.floor((window.innerHeight - 210) / 2))
const tradeStudies: Piece[] = ['原版 · 买卖标记', '持仓区间', '开平连线', '单笔回放'].map((name, i) => [
  ['study-original', 'study-hold', 'study-links', 'study-replay'][i], name,
  studyWidth, studyHeight, (i % 2) * (studyWidth + 36), Math.floor(i / 2) * (studyHeight + 68),
])
const sets = new Map<string, Piece[]>([
  [dock, [['dock','自由工作区 · 模拟交易',deskWidth,deskHeight,0,0]]],
  ['交易表达', tradeStudies],
  [journey, [['journey', '模拟交易 · 自选、看盘、下单、管仓与复盘', deskWidth, deskHeight, 0, 0]]],
  [previewGroup, previewPieces],
  [
    marketLayout,
    [
      ['desk-chart', '图表 · 模拟交易', 886, 584, 0, 0],
      ['desk-accounts', '账户', 886, 246, 0, 880 - 246],
      ['desk-orderBook', '订单簿 · Delta · DOM', 338, 880, 904, 0],
      ['desk-orderTicket', '交易 · 模拟盘', 380, 880, 1260, 0],
    ],
  ],
  ...previewGroups,
  ...waveGroups,
  [compareGroup, compareTickets],
  [
    '图上交易',
    [
      ['desk-chart', '模拟图表 · 从持仓价拖出 TP / SL，在挂单线上点 × 撤单', 920, 532, 0, 0],
      ['desk-orderTicket', `下单 · KatanaUI ${katanaUIVersion}`, 386, 868, 964, 0],
      ['desk-accounts', '同一模拟账户 · 当前委托、仓位与成交', 920, 260, 0, 608],
    ],
  ],
  ['交易原件', TRADE_PARTS.map(([id, ...rest]): Piece => ['trade-' + id, ...rest])],
  ...tradeFlows,
  ['账户与自选', main],
  ['自选联动', watching],
  ['盘口与下单', book],
  ['回测与复盘', replay],
])
const placed = new Set([...sets.values()].flat().map(([id]) => id))
const sectors: Record<string, string> = {
  'A 股市场':
    'indices market-breadth market-pulse breadth-distribution breadth-day quotes market-strip fear-greed intraday',
  'A 股涨停':
    'limit-ladder ladder-groups seal-times limit-pools seal-book limit-up-feed resealed broken-drop limit-desk',
  'A 股资金':
    'dragon-tiger dragon-tiger-traders dragon-tiger-seats fund-flow stock-flow big-orders auction turnover-forecast',
  'A 股排行': 'popularity soaring gainers losers amount turnover period-rank rps new-high',
  'A 股板块':
    'hot-boards board-rank board-rank-rotation sector-map concept-map sina-boards board-members board-rotation board-strength',
  'A 股题材': 'theme-pool themes theme-rotation theme-members sentiment-history market-phase mainline day-ladder',
  'A 股复盘': 'daily-digest close-compare similar-days market-changes speed-up speed-down abnormal-edge',
  'A 股资讯': 'news announcements reminders events financials key-news',
  外围市场: 'overseas global-indices futures futures-oi',
}
const byTool = new Map(
  Object.entries(sectors).flatMap(([key, ids]) => ids.split(' ').map((id) => ['cn-' + id, key] as const)),
)
export const panels = new Map<string, { kind: string; tool?: string }>()
for (const item of CATALOG_ITEMS) {
  if (!isBuilt(item.kind) || ['dom', 'bookDelta', 'orderTicket'].includes(item.kind)) continue
  const id = item.tool ?? item.kind
  panels.set(id, item)
  if (placed.has(id)) continue
  const group = id.startsWith('cn-')
    ? (byTool.get(id) ?? 'A 股市场')
    : [
          'positions',
          'orders',
          'trades',
          'journal',
          'accounts',
          'riskBoard',
          'riskManager',
          'replayTrading',
        ].includes(id)
      ? '交易'
      : [
            'smartTape',
            'bidAskTape',
            'allPrices',
            'heatmap',
            'symbolDetails',
            'tradesLiquidations',
            'volumeStats',
            'liquidityStats',
            'marketStats',
          ].includes(id)
        ? '行情'
        : item.tool || ['analysis', 'screener', 'scriptScreener', 'editor'].includes(id)
          ? '分析'
          : ['web', 'news', 'extensionWidget', 'alerts', 'objects', 'help', 'logs'].includes(id)
            ? '工具'
            : '工作区'
  const pieces = sets.get(group) ?? []
  const i = pieces.length
  pieces.push([id, item.name, 710, 410, (i % 3) * 777, Math.floor(i / 3) * 540])
  sets.set(group, pieces)
}
const params = new URLSearchParams(location.search)
const solo = params.get('solo')
const group = params.get('group')
const section = group && sets.has(group) ? group : dock
const active = solo
  ? [...sets.values()]
      .flat()
      .filter(([id]) => id === solo)
      .slice(0, 1)
  : sets.get(section)!
export function pieceKey(id: string) {
  if (solo || id.startsWith('unused-')) return id
  if (section === marketLayout) return 'market-' + id
  if (id.startsWith('wave-') || id.startsWith('next-')) return section + '-' + id
  return (section === compareGroup ? 'native-' : section === '自选联动' ? 'watch-' : 'part-') + id
}
export const views = active.map(([id]) => id).filter((id) => !id.startsWith('unused-'))
for (const [id, name, w, h, x, y] of active) {
  const template = document.createElement('template')
  template.id = solo ? id : pieceKey(id)
  Object.assign(template.dataset, { name, w, h, x, y })
  document.body.append(template)
}
if (!solo) {
  const nav = document.createElement('nav')
  nav.className = 'parts-nav'
  for (const [key] of sets) {
    const a = document.createElement('a')
    a.textContent = key === previewGroup ? `${key} · ${katanaUIVersion}` : key
    a.href = key === dock ? './' : '?group=' + encodeURIComponent(key)
    if (key === section) a.setAttribute('aria-current', 'page')
    nav.append(a)
  }
  document.body.append(nav)
  nav.querySelector('[aria-current]')?.scrollIntoView({ inline: 'nearest' })
  // 原生白板按路径保存同一套缩放。切组时用原生 Fit 显示这一组的完整范围。
  const key = 'katana:parts:group'
  const viewport = section + ':' + active.map(([id,,w,h,x,y]) => [id,w,h,x,y].join('/')).join(',')
  if (sessionStorage.getItem(key) !== viewport) {
    window.addEventListener(
      'load',
      () =>
        requestAnimationFrame(() => {
          document.querySelector<HTMLButtonElement>('.tc-controls button[aria-label="Fit all items"]')?.click()
          sessionStorage.setItem(key, viewport)
        }),
      { once: true },
    )
  }
}
