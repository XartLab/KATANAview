// 面板清单（PanelSpec）注册表完整性测试。
// GOLDEN_COMMAND_PANELS 是迁移前 dashboard.tsx 里手工维护的 COMMAND_PANELS 表的固定快照
// （见 git 历史 components/terminal/dashboard.tsx 迁移前版本），issue #16 在其上补丁式追加
// POS/ORDERS 两个新别名（PositionsOrders 面板升级替代 order-ticket，PanelType 'order' 字符串
// 沿用不变，PORT/TRADE 旧别名继续指向同一 type），issue #17 再补丁式追加 TICKET/QTRADE
// 两个新别名（TradeTicket+QuickTradeBar 面板，新 PanelType 'ticket'，不与既有 'order' 冲突）；
// issue #20 再补丁式追加 HKEYS/HOTKEYS（HotkeyCenter 面板，新 PanelType 'hotkeys'）；
// issue #10 再补丁式追加 DEBUG/OFDEBUG（OrderflowDebugPanel，P0.5 §7 Debug Telemetry，
// 新 PanelType 'orderflowdebug'）
// ——不整体从当前代码派生，保证测试真的是"迁移前 vs 迁移后"的独立对照，而不是拿注册表验证它自己。
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { createExecutionGateway } from '@/lib/execution-gateway'
import {
  COMMAND_PANELS,
  PANEL_META,
  PANEL_SPECS,
  renderPanel,
  type PanelContext,
  type PanelType,
} from './panel-registry'
import { panelSourceLabel } from '@/lib/panel-spec'

// 迁移前 dashboard.tsx 的 COMMAND_PANELS 表，逐条硬编码（51 个别名，来自 issue #5 golden reference），
// + issue #16 追加的 POS/ORDERS（PositionsOrders 面板新增命令别名）
const GOLDEN_COMMAND_PANELS: Record<string, PanelType> = {
  WL: 'watchlist',
  GP: 'chart',
  CHART: 'chart',
  OB: 'orderbook',
  DOM: 'orderbook',
  DEPTH: 'orderbook',
  TAPE: 'tape',
  TS: 'tape',
  TIME: 'tape',
  FP: 'footprint',
  FOOT: 'footprint',
  FLOW: 'footprint',
  NEWS: 'news',
  POKIE: 'pokieticker',
  WHY: 'pokieticker',
  SCR: 'screener',
  OPT: 'options',
  OMON: 'options',
  AI: 'ai',
  PM: 'prediction',
  TRADE: 'order',
  PORT: 'order',
  POS: 'order',
  ORDERS: 'order',
  TICKET: 'ticket',
  QTRADE: 'ticket',
  ALRT: 'alerts',
  HMAP: 'heatmap',
  LHM: 'liquidity',
  LHMAP: 'liquidity',
  BOOKMAP: 'liquidity',
  TT: 'tvterminal',
  BT: 'backtest',
  VIZ: 'viz',
  FIN: 'financials',
  RATIO: 'fundmetrics',
  HOLD: 'shareholding',
  DIV: 'dividends',
  SENT: 'sentiment',
  CAL: 'events',
  RRG: 'rotation',
  // CERE-381：板块轮动改读 TSP RPS 轮动矩阵，补 RPS 别名（RRG 保留给肌肉记忆）；
  // 新增涨停梯队面板（PanelType 'limitup'）带 LADDER/LIMITUP 两个别名。
  RPS: 'rotation',
  LADDER: 'limitup',
  LIMITUP: 'limitup',
  OPTA: 'optanalytics',
  PORTA: 'portanalytics',
  CORR: 'correlation',
  STRESS: 'stresstest',
  INTEL: 'intel',
  FX: 'fx',
  JRNL: 'journal',
  STAT: 'journal',
  WEB: 'web',
  VBT: 'vbtstats',
  SWEEP: 'vbtsweep',
  MRET: 'vbtmonthly',
  MAE: 'vbtmaemfe',
  EVID: 'evidence',
  OFS: 'flowsummary',
  OFC: 'orderflowchart',
  HKEYS: 'hotkeys',
  HOTKEYS: 'hotkeys',
  DEBUG: 'orderflowdebug',
  OFDEBUG: 'orderflowdebug',
  CONCEPTS: 'concepts',
  CONCEPT: 'concepts',
  CPT: 'concepts',
  MKTOV: 'marketoverview',
  IDX: 'indexstrip',
  SCAN: 'marketscan',
  TPO: 'tpo',
  TICKSTREAM: 'tickstream',
  DEPTHPROFILE: 'depthprofile',
  DP: 'depthprofile',
  LIQHEAT: 'liquidation',
  LHEAT: 'liquidation',
  // CERE-357 补丁式追加：TradingView 官方 widget 首批复用面板命令别名
  TVSYM: 'tvsymbolinfo',
  TVCO: 'tvcompany',
  TVFUND: 'tvfundamental',
  TVNEWS: 'tvnews',
  TVCAL: 'tvcalendar',
  TVMKT: 'tvmarketoverview',
  TVHEAT: 'tvstockheatmap',
  TVCRYPTO: 'tvcryptoheatmap',
  TVTAG: 'tvtickertag',
  TVMINI: 'tvminichart',
  // CERE-399 R2-B 补丁式追加：盘中异动与情绪周期的 GO bar 别名
  ABN: 'abnormal',
  ABNORMAL: 'abnormal',
  REGIME: 'regime',
  CYCLE: 'regime',
}
// 迁移前 39 个 PanelType（PANEL_META 的 key 集合）+ issue #17 追加 'ticket'
// + issue #20 追加 'hotkeys' + issue #10 追加 'orderflowdebug'，逐条硬编码
// Phase 4.2 追加 'tpo'（TPO profile 面板，命令 TPO）
// Phase 2.2/2.3/3.1 追加 'tickstream' / 'depthprofile' / 'liquidation'
const GOLDEN_PANEL_TYPES: PanelType[] = [
  'watchlist', 'chart', 'orderbook', 'tape', 'tickstream', 'depthprofile', 'footprint', 'liquidity', 'news', 'pokieticker',
  'screener', 'options', 'ai', 'prediction', 'order', 'alerts', 'heatmap',
  'tvterminal', 'backtest', 'viz', 'financials', 'fundmetrics', 'shareholding',
  'dividends', 'sentiment', 'events', 'rotation', 'concepts', 'optanalytics', 'portanalytics',
  'correlation', 'stresstest', 'intel', 'fx', 'journal', 'web', 'vbtstats',
  'vbtsweep', 'vbtmonthly', 'vbtmaemfe', 'evidence', 'flowsummary', 'orderflowchart',
  'ticket', 'hotkeys', 'orderflowdebug', 'marketoverview', 'indexstrip', 'marketscan',
  'tpo', 'liquidation', 'limitup',
  // CERE-357 补丁式追加
  'tvsymbolinfo', 'tvcompany', 'tvfundamental', 'tvnews', 'tvcalendar',
  'tvmarketoverview', 'tvstockheatmap', 'tvcryptoheatmap', 'tvtickertag', 'tvminichart',
  // CERE-399 R2-B 补丁式追加：市场级 TSP 面板（门控走 universe，不绑单一交易品种）
  'abnormal', 'regime',
]

// 单例语义面板（自选股/新闻/日志/告警/筛选器/热力图等状态类）——按 issue #5 判断标准应为 multiInstance:false
// 'ticket'（TradeTicket）不在此列——同一工作区允许对不同标的各开一张下单票，multiInstance:true。
// issue #10 新增 orderflowdebug：全局调试面板，同类语义只需一个实例。
const EXPECTED_SINGLETON_TYPES = new Set<PanelType>([
  'watchlist', 'news', 'journal', 'alerts', 'screener', 'heatmap', 'events',
  'intel', 'evidence', 'web', 'order', 'prediction', 'rotation', 'concepts', 'portanalytics',
  'stresstest', 'correlation', 'fx', 'flowsummary', 'viz', 'hotkeys', 'orderflowdebug',
  'marketoverview', 'indexstrip', 'marketscan', 'limitup',
  // CERE-399 R2-B：市场级面板同类语义只需一个实例
  'abnormal', 'regime',
  // CERE-357：症状面板型（无品种联动）的 4 个 TV widget 也是单例语义
  'tvcalendar', 'tvmarketoverview', 'tvstockheatmap', 'tvcryptoheatmap',
])

describe('panel-registry completeness', () => {
  it('has exactly 64 panel specs', () => {
    expect(PANEL_SPECS.length).toBe(64)
  })

  it('every spec has complete meta (label/icon/dims/lane, no empty strings, positive dims)', () => {
    for (const spec of PANEL_SPECS) {
      expect(spec.meta.label, `${spec.type}.meta.label`).toBeTruthy()
      expect(spec.meta.icon, `${spec.type}.meta.icon`).toBeTruthy()
      expect(spec.meta.w, `${spec.type}.meta.w`).toBeGreaterThan(0)
      expect(spec.meta.h, `${spec.type}.meta.h`).toBeGreaterThan(0)
      expect(spec.meta.minW, `${spec.type}.meta.minW`).toBeGreaterThan(0)
      expect(spec.meta.minH, `${spec.type}.meta.minH`).toBeGreaterThan(0)
      expect(spec.meta.lane, `${spec.type}.meta.lane`).toBeDefined()
      expect(['HOT', 'WARM', 'SLOW', 'HYBRID', 'AUDIT']).toContain(spec.meta.lane.tier)
      expect(['kd-feed', 'amarket', 'query', 'worker-job', 'local', 'market-data']).toContain(spec.meta.lane.transport)
      expect(['FIXTURE', 'LIVE', 'PARTIAL', 'STALE', 'SNAPSHOT']).toContain(spec.meta.lane.mode)
      if (['vbtstats', 'vbtsweep', 'vbtmonthly', 'vbtmaemfe'].includes(spec.type)) {
        expect(spec.meta.lane.mode, `${spec.type} fixture fallback must not claim LIVE`).toBe('FIXTURE')
      }
    }
  })
  it('renders fixture lane provenance as SYNTHETIC FIXTURE instead of LIVE', () => {
    expect(panelSourceLabel('FIXTURE')).toBe('SYNTHETIC FIXTURE')
    expect(panelSourceLabel('FIXTURE')).not.toBe('LIVE')
    expect(panelSourceLabel('LIVE')).toBe('LIVE')
    expect(panelSourceLabel('PARTIAL')).toBe('PARTIAL')
  })

  // issue #19 给 'chart' 面板加了非空 settings（指标目录抽屉的存在信号，见 price-chart.tsx
  // CHART_SETTINGS 注释）；issue #13 给 'footprint' 加了非空 settings（模式/POC/失衡设置，
  // 见 lib/footprint-modes.ts FOOTPRINT_FIELD_SPECS）；issue #15 给 'tape' 加了 Smart Tape
  // 设置 schema（见 tape.tsx TAPE_SETTINGS）；issue #12 给 'orderbook'（DOM Ladder）加了
  // General tab 四项标量（见 order-book.tsx DOM_GENERAL_SETTINGS 注释）；issue #14 给
  // 'liquidity' 加了 ring buffer 容量/强度/衰减/列宽/色带（见 liquidity-heatmap.tsx LHM_SETTINGS）；
  // issue #8 收尾给 'orderflowchart'（OFC）加了大单气泡阈值 / 每 bar 上限两项（见
  // lib/orderflow-chart-settings.ts ORDERFLOW_CHART_FIELD_SPECS）——issue #8 要求的三个试点面板
  // （足迹图 #13 / OFC 本片 / K线 #19）至此全部补齐——其余面板本片行为不变，仍断言 settings:[]。
  const EXPECTED_NON_EMPTY_SETTINGS = new Set<PanelType>([
    'chart',
    'footprint',
    'tape',
    'orderbook',
    'liquidity',
    'orderflowchart',
    'tpo',
    'depthprofile',
    'liquidation',
    // CERE-381：涨停梯队的梯队方向与盘中刷新间隔是每实例可调项，走通用设置抽屉。
    'limitup',
    // CERE-399 R2-B：异动的视图/阈值与情绪周期的口径都是每实例可调项。
    'abnormal',
    'regime',
  ])

  it('every spec has a component, commands array, and empty settings except issue #19/#13/#14/#8 pilot panels', () => {
    for (const spec of PANEL_SPECS) {
      expect(spec.component, `${spec.type}.component`).toBeDefined()
      expect(Array.isArray(spec.commands), `${spec.type}.commands`).toBe(true)
      expect(spec.commands.length, `${spec.type}.commands should be non-empty`).toBeGreaterThan(0)
      if (EXPECTED_NON_EMPTY_SETTINGS.has(spec.type)) {
        expect(spec.settings.length, `${spec.type}.settings should be non-empty`).toBeGreaterThan(0)
      } else {
        expect(spec.settings, `${spec.type}.settings`).toEqual([])
      }
    }
  })

  it('derived PanelType union matches the pre-migration 39 types + issue #10 orderflowdebug exactly (order-independent)', () => {
    const derivedTypes = PANEL_SPECS.map((s) => s.type)
    expect(new Set(derivedTypes)).toEqual(new Set(GOLDEN_PANEL_TYPES))
    expect(derivedTypes.length).toBe(GOLDEN_PANEL_TYPES.length)
  })

  it('all 49+ command aliases are collision-free (each alias maps to exactly one type)', () => {
    const seen = new Map<string, PanelType>()
    const collisions: string[] = []
    for (const spec of PANEL_SPECS) {
      for (const code of spec.commands) {
        if (seen.has(code) && seen.get(code) !== spec.type) {
          collisions.push(`${code}: ${seen.get(code)} vs ${spec.type}`)
        }
        seen.set(code, spec.type)
      }
    }
    expect(collisions, `alias collisions found: ${collisions.join(', ')}`).toEqual([])
  })

  it('derived COMMAND_PANELS map equals the pre-migration golden table exactly', () => {
    expect(COMMAND_PANELS).toEqual(GOLDEN_COMMAND_PANELS)
    expect(Object.keys(COMMAND_PANELS).length).toBe(Object.keys(GOLDEN_COMMAND_PANELS).length)
  })

  it('derived PANEL_META has one entry per panel type with matching meta payloads', () => {
    for (const spec of PANEL_SPECS) {
      expect(PANEL_META[spec.type]).toEqual(spec.meta)
    }
    expect(Object.keys(PANEL_META).length).toBe(PANEL_SPECS.length)
  })

  it('multiInstance flags are booleans, and known singleton panels (watchlist/news/journal/status-like) are false', () => {
    for (const spec of PANEL_SPECS) {
      expect(typeof spec.multiInstance, `${spec.type}.multiInstance`).toBe('boolean')
    }
    for (const type of EXPECTED_SINGLETON_TYPES) {
      const spec = PANEL_SPECS.find((s) => s.type === type)
      expect(spec, `spec for ${type} should exist`).toBeDefined()
      expect(spec!.multiInstance, `${type}.multiInstance should be false (singleton)`).toBe(false)
    }
  })

  it('quoteBound flags are booleans', () => {
    for (const spec of PANEL_SPECS) {
      expect(typeof spec.quoteBound, `${spec.type}.quoteBound`).toBe('boolean')
    }
  })

  it('no duplicate panel types in the spec array', () => {
    const types = PANEL_SPECS.map((s) => s.type)
    expect(new Set(types).size).toBe(types.length)
  })

  it('injects the same Execution Gateway into every trading surface', () => {
    const executionGateway = createExecutionGateway()
    const ctx = {
      quotes: [],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: {},
      onSelect: () => undefined,
      executionGateway,
    } as unknown as PanelContext

    for (const type of ['orderbook', 'ticket', 'tvterminal'] as const) {
      const element = renderPanel(
        { id: `${type}-1`, type, containerId: 'container-1', group: null, config: {} },
        ctx,
        () => undefined,
      ) as ReactElement<{ executionGateway?: unknown }>

      expect(element.props.executionGateway, type).toBe(executionGateway)
    }
  })

  it('injects Tape settings with the owning instance id', () => {
    const onConfigChange = vi.fn()
    const panel = {
      id: 'tape-7',
      type: 'tape',
      containerId: 'container-1',
      group: 'A',
      config: { aggregate: false, showMilliseconds: true },
    } as const
    const ctx = {
      quotes: [{ symbol: 'AAPL', price: 100 }],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: { A: 'AAPL' },
      onSelect: () => undefined,
      executionGateway: createExecutionGateway(),
    } as unknown as PanelContext

    const element = renderPanel(panel, ctx, () => undefined, onConfigChange) as ReactElement<{
      config?: Record<string, unknown>
      onConfigChange?: (config: Record<string, unknown>) => void
    }>

    expect(element.props.config).toEqual(panel.config)
    element.props.onConfigChange?.({ aggregate: true })
    expect(onConfigChange).toHaveBeenCalledWith(panel.id, { aggregate: true })
  })

  it('injects the global selection callback into the concepts panel', () => {
    const executionGateway = createExecutionGateway()
    const onSelect = () => undefined
    const ctx = {
      quotes: [],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: {},
      onSelect,
      executionGateway,
    } as unknown as PanelContext

    const element = renderPanel(
      { id: 'concepts-1', type: 'concepts', containerId: 'container-1', group: null, config: {} },
      ctx,
      () => undefined,
    ) as ReactElement<{ onSelect?: (symbol: string) => void }>

    expect(element.props.onSelect).toBe(onSelect)
  })
  it('keeps every migrated page family backed by a concrete registered panel', () => {
    const pageFamilies = {
      portfolio: ['portanalytics', 'financials', 'fundmetrics', 'shareholding', 'dividends'],
      derivatives: ['options', 'optanalytics', 'orderbook', 'footprint'],
      crossAsset: ['fx', 'chart', 'orderbook', 'tape', 'footprint'],
      research: ['screener', 'rotation', 'heatmap', 'news'],
      quantRisk: ['backtest', 'vbtstats', 'vbtsweep', 'stresstest', 'evidence'],
    } as const
    const registered = new Set(PANEL_SPECS.map((spec) => spec.type))

    for (const [family, types] of Object.entries(pageFamilies)) {
      expect(types.every((type) => registered.has(type)), family).toBe(true)
    }
  })
  it('routes ETF and derivatives detail panels through the selected quote context', () => {
    const executionGateway = createExecutionGateway()
    const quote = {
      symbol: 'SPY',
      name: '标普500 ETF',
      market: 'AMEX',
      price: 562.18,
      prevClose: 558.92,
      open: 560.2,
      high: 563.1,
      low: 559.4,
      volume: 35_240_000,
      universe: 'etf',
    } as const
    const ctx = {
      quotes: [quote],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: { A: quote.symbol },
      onSelect: () => undefined,
      executionGateway,
    } as unknown as PanelContext

    for (const type of ['financials', 'fundmetrics', 'shareholding', 'dividends', 'options', 'optanalytics'] as const) {
      const element = renderPanel(
        { id: `${type}-spy`, type, containerId: 'container-1', group: 'A', config: {} },
        ctx,
        () => undefined,
      ) as ReactElement<{ quote?: { symbol?: string } }>
      expect(element.props.quote?.symbol, type).toBe('SPY')
    }
  })
  it('wires research selection actions back to the active group', () => {
    const onSelect = vi.fn()
    const ctx = {
      quotes: [],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: {},
      onSelect,
      executionGateway: createExecutionGateway(),
    } as unknown as PanelContext

    // CERE-381：轮动矩阵改读 TSP RPS 轮动后，行列都是概念/行业名称而非交易品种，
    // 不再消费 onSelect；涨停梯队的成员是真实交易品种，点击仍驱动主组切换。
    for (const type of ['heatmap', 'limitup'] as const) {
      const element = renderPanel(
        { id: `${type}-selection`, type, containerId: 'container-1', group: null, config: {} },
        ctx,
        () => undefined,
      ) as ReactElement<{ onSelect?: (symbol: string) => void }>
      expect(element.props.onSelect, type).toBe(onSelect)
    }
  })

  it('injects the main-group symbol into every A-share gated TSP panel', () => {
    const ctx = {
      quotes: [{ symbol: '000001.SZ' }],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: { A: '600519.SS' },
      onSelect: () => undefined,
      executionGateway: createExecutionGateway(),
    } as unknown as PanelContext

    for (const type of ['concepts', 'rotation', 'limitup'] as const) {
      const element = renderPanel(
        { id: `${type}-gate`, type, containerId: 'container-1', group: null, config: {} },
        ctx,
        () => undefined,
      ) as ReactElement<{ symbol?: string }>
      expect(element.props.symbol, type).toBe('600519.SS')
    }
  })
})

// R2 面板注册闭环（CERE-399 差集台账 = 权威清单）。
//
// 这里刻意用**显式清单**而不是文件系统扫描：实验性或辅助 spec 可以合法地不注册，
// 用 glob 把「导出了 *_SPEC」当成「应当发布」会误伤它们。只有本表列出的面板才是
// 产品承诺过、必须让用户可达的面板。
//
// 缺陷背景：这些面板的实现与单测在 base SHA 4f15df4 上早已存在且全绿，但从未出现在
// PANEL_SPECS 里 —— 面板选择器加不出来、GO bar 呼不到。文件存在 + 单测绿不等于已交付。
// 此前的注册表测试只对照「迁移前 vs 迁移后」，没有任何断言要求「产品承诺过的面板
// 必须在注册表里」，于是它们静默滞留。
//
// 本表只列 base SHA 4f15df4 上**已提交**的面板。CERE-399 还承诺了龙虎榜(dragontiger)、
// 盘前风向标(auction)、盘后复盘(recap)、监控规则(monitorrules)，但这四个在 base 上是
// 别的 worktree 里的未跟踪在途文件，不在本 change 范围内 —— 等其 owner 提交并给出
// receipt 后单独整合，届时把它们追加到本表。
const REQUIRED_R2_PANEL_TYPES: readonly PanelType[] = [
  'abnormal', // R2-B 盘中异动
  'regime', // R2-B 情绪周期（regime 5 档 / 6 阶段 / 主线）
]

describe('R2 承诺面板必须用户可达', () => {
  it('每个承诺面板都在 PANEL_SPECS 里注册', () => {
    const registered = new Set(PANEL_SPECS.map((spec) => spec.type))
    const missing = REQUIRED_R2_PANEL_TYPES.filter((type) => !registered.has(type))
    expect(missing, `CERE-399 承诺的面板未注册，用户无法从面板选择器加出：${missing.join(', ')}`).toEqual([])
  })

  it('每个承诺面板在 PANEL_META 里有可供面板选择器渲染的完整条目', () => {
    for (const type of REQUIRED_R2_PANEL_TYPES) {
      const meta = PANEL_META[type]
      expect(meta, `${type} 不在 PANEL_META 中`).toBeDefined()
      expect(meta.label, `${type}.label —— 面板选择器要显示名字`).toBeTruthy()
      expect(meta.icon, `${type}.icon`).toBeTruthy()
      expect(meta.w, `${type}.w`).toBeGreaterThan(0)
      expect(meta.h, `${type}.h`).toBeGreaterThan(0)
    }
  })

  it('每个承诺面板至少有一个 GO bar 命令别名', () => {
    const aliasesByType = new Map<PanelType, string[]>()
    for (const [alias, type] of Object.entries(COMMAND_PANELS)) {
      const list = aliasesByType.get(type) ?? []
      list.push(alias)
      aliasesByType.set(type, list)
    }
    for (const type of REQUIRED_R2_PANEL_TYPES) {
      expect(aliasesByType.get(type) ?? [], `${type} 没有命令别名，GO bar 呼不到`).not.toEqual([])
    }
  })

  it('每个承诺面板能被 renderPanel 渲染出组件', () => {
    const ctx = {
      quotes: [{ symbol: '600519.SS' }],
      indices: [],
      news: [],
      predictions: [],
      groupQuotes: { A: '600519.SS' },
      onSelect: () => undefined,
      executionGateway: createExecutionGateway(),
    } as unknown as PanelContext

    for (const type of REQUIRED_R2_PANEL_TYPES) {
      const element = renderPanel(
        { id: `${type}-reach`, type, containerId: 'container-1', group: null, config: {} },
        ctx,
        () => undefined,
      )
      expect(element, `${type} renderPanel 返回空`).not.toBeNull()
    }
  })
})
