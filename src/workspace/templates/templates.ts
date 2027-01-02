// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { BOARD_GROUPS, BUILT_IN_BOARDS, type BoardGroup } from '../../analysis/board'
import { availableIn, type MarketScope, type PanelKind } from '../../panels/catalog'
import type { MyWorkspaceTemplate } from '../../panels/kit/host'
import type { PanelInstance } from '../../panels/kit/types'
import {
  decodeWorkspaceState,
  serializeWorkspaceState,
  validId,
  WORKSPACE_VERSION,
  type ConsoleWorkspace,
  type WorkspaceState,
} from '../model'
import { splitCells, type CellRect, type SplitNode } from '../pane/split-tree'
import { buildLayout, type LayoutSpec, type WorkspaceSpec } from '../workspace-spec'

// 工作区模板（决策记录 0001：工作区是模板，不是固定标签）：新建工作区时可以选一份，按它搭好分格、每格的面板与联动组。
// 模板就是一份工作区规格（workspace-spec.ts，跟 Agent 交整个工作区用的是同一种东西），所以搭出来的工作区跟手工搭的没有区别，随便改。
// A 股的模板照复盘吧的页面分组（#782 起头，#1801 补齐；用户 2026-11-12：「他的还有很多模板，我们先都整合出来」）：
// 看板类的每份内置看板（analysis/board.ts 的 BUILT_IN_BOARDS）是一份模板；「多股同屏」是几张图表并排，不是看板。

// 交易所 · 加密货币一组（#2279）照 OKX 网页版「我的工作区 › 布局模板」（BTC/USDT 现货，未登录，2026-11-23 实操）：
// 标准、专业（左 / 右）、K 线交易、多图。它的期权布局没有收：目录里还没有期权 T 型报价面板，模板里不放「未实装」格。

export type TemplateGroup = BoardGroup | 'crypto' | 'trading'

/**
 * 「从模板新建」里的分组：A 股先是我们自己的「全天看盘」（#3124），其后六组照复盘吧（analysis/board.ts 的 BOARD_GROUPS），交易所一组在后。
 * markets 是这一组对口的市场，跟面板目录的 markets 同一个意思（catalog.ts 的 availableIn），排序用。
 */
export const TEMPLATE_GROUPS: readonly { id: TemplateGroup; name: () => string; markets?: readonly MarketScope[] }[] = [
  { id: 'trading', name: () => t`交易` },
  // 「通用」组（#2236 的交易布局）不限市场，其余复盘吧分组只对口 A 股。
  ...BOARD_GROUPS.map((group) => (group.id === 'general' ? group : { ...group, markets: ['cn'] as const })),
  { id: 'crypto', name: () => t`交易所 · 加密货币`, markets: ['crypto'] },
]

/**
 * 按工作区的市场排分组：对口的组排在前面，其余照原来的次序。对不对口用面板目录按市场裁剪的同一条判据（availableIn），
 * 所以跨市场的工作区样样对口、次序不变；A 股工作区也不变（A 股六组本来就在前）。
 */
export function templateGroupsFor(market: MarketScope): (typeof TEMPLATE_GROUPS)[number][] {
  // 专门对口这个市场的组最前，不限市场的「通用」其次，别的市场的组最后；同一档里照原来的次序。
  const rank = (group: (typeof TEMPLATE_GROUPS)[number]) =>
    !availableIn(group, market) ? 0 : group.markets && market !== 'all' ? 2 : 1
  return [...TEMPLATE_GROUPS].sort((a, b) => rank(b) - rank(a))
}

export type WorkspaceTemplate = {
  id: string
  /** 模板菜单里归在哪一组（TEMPLATE_GROUPS）。 */
  group: TemplateGroup
  /** 模板的名字，也是搭出来的工作区的名字。 */
  name: () => string
  /** 一句话说这个模板里有什么，写在菜单项的提示里。 */
  description: () => string
  spec: () => WorkspaceSpec
}

// 模板按任务命名（#2355）：「A 股盘面」这份看板作模板叫「A 股复盘」（看板自己的名字不动，analysis/board.ts 是枢纽文件，面板标题仍是它）。
// 「交易」在别处译成 Trades（成交），模板名是 Trading：加个上下文分开译。
const tradingName = () => t({ message: '交易', context: '工作区模板名' })
const templateName = (id: string, boardName: string): string => (id === 'cn-overview' ? t`A 股复盘` : boardName)

// 看板模板的工作区里就放这一个面板，进联动组 A（用户 2026-11-11 定：一个面板里的组件网格，不是七个面板各带一套头）。
// 带「万能格」的看板（#2468）：左边看板，右边上面主图、下面品种详情，三个面板同一联动组——点看板里任何一行，图与详情一起换。
// 版式照「个股盯盘」（右列主图在上、详情在下）；看板占七成是 1600 宽下估的（池子明细十几列要宽），没有逐格实测。
// 哪些看板带：要一路点到个股、又没有整屏宽报头的那几份（寻龙看盘、龙虎榜、选股分析）。带「市场状态」报头条的看板（涨停复盘、板块涨跌、
// A 股复盘、短线盯盘……）先不带：报头是按整屏宽排的一行，挤到七成宽会折成两行、上一行被裁（2026-11-30 在 1760 宽下看到），等报头能自己换行再加。
const WITH_DETAILS: ReadonlySet<string> = new Set(['cn-xunlong', 'cn-dragon-tiger-desk', 'cn-screen'])
/**
 * 龙虎榜看板下面再放两份工具（#2663）：龙虎榜 Top5 与席位透视，并排，同一联动组（交易日、品种一起跟）。
 * 本该是看板里的两格（analysis/board.ts 的 cn-dragon-tiger-desk），那是枢纽文件、这一单不改，先在模板里放成两个分析面板。
 * 看板占上面 55%：上榜个股六七行加报头约 330px，900 高的屏上下各留四百多像素（2026-12-05 在 1600×900 的浏览器里看的）。
 */
const BELOW_BOARD: Readonly<Record<string, readonly [string, string]>> = {
  'cn-dragon-tiger-desk': ['cn-dragon-tiger-top', 'cn-dragon-tiger-seat-view'],
}
/**
 * 带下方两份工具的看板，左右分得宽一点：76%。依据：上榜个股表要放名称、净买入与一排四个席位小块才看得到席位（点开是买卖前五），
 * 2026-12-05 在 1600×900 的浏览器里量，七成宽时那一格约 660px、席位整列被收进「+N 列」；76% 时约 720px。
 */
const BELOW_BOARD_RATIO = 0.76
// 联动组一开始就选好品种的看板（#2661）：「指数」的日 K 与分时要一只品种，新建时先放上证指数，不让三格一起写「先选一只」。
const BOARD_SYMBOL: Readonly<Record<string, string>> = { 'cn-index': '000001.XSHG' }
const board = (id: string): WorkspaceSpec => {
  const found = BUILT_IN_BOARDS.find((item) => item.id === id)
  const below = BELOW_BOARD[id]
  const main: LayoutSpec = below
    ? {
        split: 'column',
        ratio: 0.55,
        children: [
          { panels: [{ kind: 'analysis', board: id, group: 'A' }] },
          {
            split: 'row',
            ratio: 0.5,
            children: [
              { panels: [{ kind: 'analysis', tool: below[0], group: 'A' }] },
              { panels: [{ kind: 'analysis', tool: below[1], group: 'A' }] },
            ],
          },
        ],
      }
    : { panels: [{ kind: 'analysis', board: id, group: 'A' }] }
  if (WITH_DETAILS.has(id))
    return {
      name: found ? templateName(id, found.name) : undefined,
      layout: {
        split: 'row',
        ratio: below ? BELOW_BOARD_RATIO : 0.7,
        children: [
          main,
          {
            split: 'column',
            ratio: 0.5,
            children: [
              { panels: [{ kind: 'chart', group: 'A' }] },
              { panels: [{ kind: 'symbolDetails', group: 'A' }] },
            ],
          },
        ],
      },
    }
  return {
    name: found ? templateName(id, found.name) : undefined,
    layout: {
      panels: [{ kind: 'analysis', board: id, group: 'A', ...(BOARD_SYMBOL[id] ? { symbol: BOARD_SYMBOL[id] } : {}) }],
    },
  }
}

// 多股同屏（复盘吧「多股同屏对比系统」，84x.cn/t/duogu，2026-11-12 读）：它默认上证、创业板、科创 50 三张分时并排。
// 我们放三张图表，各自不进联动组（进了同一组会跟着换成同一个品种）；周期在图表里切。
const compare = (): WorkspaceSpec => ({
  name: t`多股同屏`,
  layout: {
    split: 'row',
    ratio: 0.34,
    children: [
      { panels: [{ kind: 'chart', symbol: '000001.XSHG' }] },
      {
        split: 'row',
        children: [
          { panels: [{ kind: 'chart', symbol: '399006.XSHE' }] },
          { panels: [{ kind: 'chart', symbol: '000688.XSHG' }] },
        ],
      },
    ],
  },
})

// #3033，照 design/account-board/journey.css 的窄屏布局（2026-12-23 读）：自选 260px，账户横跨底部占 21%。
// 按用户 1095px 窗口换算，票据沿用 OpenMarket 的 TRADE_RAIL_WIDTH（2026-12-22 读自 route-core-BOlF3qot.js）。
const wideDeskLayout = (): LayoutSpec => {
  const width = 1095
  const leftWidth = width - 316
  const side = cell('watchlist', 'orderBook')
  const chart = cell('chart', 'symbolDetails', 'depthChart', 'smartTape')
  const top = row(leftWidth / width, row(260 / leftWidth, side, chart), cell('orderTicket'))
  return column(1 - 0.21, top, account())
}

// 个股盯盘（复盘吧对照表 Z87，#2168）：左边候选列表（自选），右边上面主图、下面品种详情，三个面板同一联动组：点列表里一行，图与详情一起换。
// 复盘吧「个股盯盘」页的版式是候选 / 主图 / 详情三块，2026-11-20 对照表里记「候选列表、主图、详情联动」；页面本身没有再读。
const watch = (): WorkspaceSpec => ({
  name: t`个股盯盘`,
  layout: {
    split: 'row',
    ratio: 0.3,
    children: [
      { panels: [{ kind: 'watchlist', group: 'A' }] },
      {
        split: 'column',
        ratio: 0.62,
        children: [{ panels: [{ kind: 'chart', group: 'A' }] }, { panels: [{ kind: 'symbolDetails', group: 'A' }] }],
      },
    ],
  },
})

// 每日复盘（#2423，复盘吧「复盘」页的做法：左边看全市场、右边看个股）：左边上面是热点概览（分时加板块异动旗），下面左是赚钱效应、强弱对比、短线情绪、
// 市场环境四个页签，右上是今日盘面、前三概念、市场真实热度（未实装）三个页签，右下是人气股与板块成分（点热点概览里的板块，成分跟着换）；右边上下两张图表（分时、日线）看联动组 A 里的那只票。
// 左边点一只票或一个板块，联动组 A 换成它，右边两张图跟着换；换交易日（/tradeDate）整页的数跟着换。图表的周期 M1、D 写在面板的初始设置里。
const review = (): WorkspaceSpec => ({
  name: t`每日复盘`,
  layout: {
    split: 'row',
    ratio: 0.58,
    children: [
      {
        split: 'column',
        ratio: 0.5,
        children: [
          { panels: [{ kind: 'analysis', tool: 'cn-hot-overview', group: 'A' }] },
          {
            split: 'row',
            ratio: 0.66,
            children: [
              {
                panels: [
                  { kind: 'analysis', tool: 'cn-earning-effect', group: 'A', title: t`赚钱效应` },
                  { kind: 'analysis', tool: 'cn-strength', group: 'A', title: t`强弱对比` },
                  { kind: 'analysis', tool: 'cn-short-term', group: 'A', title: t`短线情绪` },
                  { kind: 'analysis', tool: 'cn-review-regime', group: 'A', title: t`市场环境` },
                ],
              },
              {
                split: 'column',
                ratio: 0.45,
                children: [
                  {
                    panels: [
                      { kind: 'analysis', tool: 'cn-market-strip', group: 'A', title: t`今日盘面` },
                      { kind: 'analysis', tool: 'cn-top-concepts', group: 'A', title: t`前三概念` },
                      { kind: 'analysis', tool: 'cn-real-heat', group: 'A', title: t`市场真实热度` },
                    ],
                  },
                  {
                    panels: [
                      { kind: 'analysis', tool: 'cn-popularity', group: 'A', title: t`人气股` },
                      { kind: 'analysis', tool: 'cn-board-members', group: 'A', title: t`板块成分` },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        split: 'column',
        ratio: 0.5,
        children: [
          {
            panels: [
              {
                kind: 'chart',
                group: 'A',
                symbol: '000001.XSHG',
                // 分时预设的设置（intraday-preset.ts）：进了分时模式，点日线换日才跟着定位。
                settings: { timeframe: 'M1', chartType: 'baseline', baselineAtPrevClose: true, axisCountdown: 'off' },
                title: t`个股分时`,
              },
            ],
          },
          { panels: [{ kind: 'chart', group: 'A', settings: { timeframe: 'D' }, title: t`个股日线` }] },
        ],
      },
    ],
  },
})

/**
 * 新标签按工作区的市场范围搭什么首屏（#2236，用户 2026-11-21：A 股是盯盘分析终端，不做交易）：A 股进门先看全市场，不是订单簿。
 * 目前取「A 股盘面」（市场状态、板块热度、连板梯队、宽度、榜单、异动）；#2194 的「题材涨停」首屏合进来后，把这一条换成它的编号。
 * 加密与跨市场的新标签保持空白。首次打开的布局单独由 FIRST_SCREEN_TEMPLATE 指定。
 */
export const DEFAULT_TEMPLATE: Partial<Record<MarketScope, string>> = { cn: 'cn-overview' }

/** 首次打开（无存档或存档损坏）时，跨市场与加密用交易布局，A 股沿用复盘看板。 */
export const FIRST_SCREEN_TEMPLATE: Partial<Record<MarketScope, string>> = {
  cn: 'cn-overview',
  crypto: 'trading-desk',
  all: 'trading-desk',
}

/**
 * 首屏换成 FIRST_SCREEN_TEMPLATE 里的模板（#2355）：model.ts 的 defaultLayout 是枢纽文件、不动，首屏的布局由这里在读完存档后换上。
 * 只管没有存档的新用户（调用方只在 fresh / invalid 时调）；存过的工作区不动、不迁移。来源记成这份模板，「恢复默认布局」回到它（#2278）。
 * 工作区的名字不动（还是自动名），免得新用户的第一个标签凭空多出一个名字。
 */
export function withFirstScreen(
  state: WorkspaceState,
  make: (kind: PanelKind, template: string) => PanelInstance,
): WorkspaceState {
  const active = state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId)
  const id = active ? FIRST_SCREEN_TEMPLATE[active.market] : undefined
  const template = id === undefined ? undefined : WORKSPACE_TEMPLATES.find((item) => item.id === id)
  if (!active || !template) return state
  const layout = buildLayout(template.spec(), (kind) => make(kind, template.id))
  return {
    ...state,
    workspaces: state.workspaces.map((workspace) =>
      workspace.id === active.id
        ? { ...workspace, layout, origin: { kind: 'template', template: template.id } }
        : workspace,
    ),
  }
}

// 交易所模板在 A 组联动。新建时由控制器按已开启的行情源选品种，恢复布局时保留模板原值。
const cell = (...kinds: PanelKind[]): LayoutSpec => ({ panels: kinds.map((kind) => ({ kind, group: 'A' as const })) })
const row = (ratio: number, first: LayoutSpec, second: LayoutSpec): LayoutSpec => ({
  split: 'row',
  ratio,
  children: [first, second],
})
const column = (ratio: number, first: LayoutSpec, second: LayoutSpec): LayoutSpec => ({
  split: 'column',
  ratio,
  children: [first, second],
})
// 盘口在上、成交在下；底栏是账户面板。比例按 1440×900 摊的，不是从 OKX 量的。
const book = () => column(0.55, cell('dom', 'depthChart'), cell('tradesLiquidations'))
const account = () => cell('accounts')
const exchange = (
  id: string,
  name: () => string,
  description: () => string,
  layout: () => LayoutSpec,
): WorkspaceTemplate => ({ id, group: 'crypto', name, description, spec: () => ({ name: name(), layout: layout() }) })

// 监控（#2355，父规格 #2351 M-C，用户 2026-11-26：第一屏看到「我的系统现在怎么样、哪里要我处理」，不是一张空 K 线）：
// 左上大格运行中心（策略 / Agent 的状态、行情时间、异常），右上收件箱（简报、任务、告警），左下账户面板，右下一张小图表，
// 给「点一下仓位或告警，看这个品种」用：账户与图表同在联动组 A，点一行图表就换到它。运行中心、收件箱不进联动组（它们不看单一品种）。
// 比例是体验值，没有出处也没有推导，测量票 #2361 在量（三种窗口下运行中心一屏看完的范围）；定值以那张票为准。
// 1920×1080 下左列约 1100 像素宽：左 0.58 : 右 0.42；左列上 0.64（运行中心要放得下监控头、任务与实例表）；
// 右列上 0.68（收件箱的列表加正文），图表只留下面约三分之一，够看走势、不抢位置。
const alone = (kind: PanelKind): LayoutSpec => ({ panels: [{ kind }] })
const monitor = (): WorkspaceSpec => ({
  name: t`监控`,
  layout: row(0.58, column(0.64, alone('runCenter'), account()), column(0.68, alone('inbox'), cell('chart'))),
})

// ARD 01、05。沿用交易台左侧主图和下方账户，给右侧实例操作留出约 480px（1360px × 0.36）。
const strategyRun = (): WorkspaceSpec => ({
  name: t`策略运行`,
  layout: row(
    0.64,
    column(0.66, cell('chart'), { panels: [{ kind: 'accounts', group: 'A' }, { kind: 'logs' }] }),
    cell('runCenter', 'orderTicket'),
  ),
})

// 白板 dock-layout.ts 的 OpenMarket 布局（2026-12-23），品种由现有行情连接和联动组选取。
// 右栏上盘口、下下单，下单时看得见报价（用户 2026-12-28：原来三个页签挤一栏「很不理想」）。
const tradingDeskLayout = (): LayoutSpec =>
  row(
    0.8,
    column(0.72, cell('chart'), account()),
    column(0.45, cell('orderBook', 'trades', 'watchlist'), {
      panels: [{ kind: 'orderTicket', group: 'A', title: t`下单` }],
    }),
  )
const wideDeskName = () => t`四格交易`

// OpenMarket 期货页（2026-12-22 实测，#2983）：1108px 中盘口占 332px，左侧主图占 552/752。
// 盘口贯穿全高，切换底部账户页签不挤压报价梯。沿用 A 组联动。
const orderFlowName = () => t`盘口盯盘`

const CRYPTO_TEMPLATES: readonly WorkspaceTemplate[] = [
  exchange(
    'crypto-standard',
    () => t`标准`,
    () => t`左边自选，中间图表，右边盘口、深度曲线与成交，底栏账户与交易日志`,
    () => column(0.72, row(0.16, cell('watchlist'), row(0.74, cell('chart'), book())), account()),
  ),
  exchange(
    'crypto-pro-left',
    () => t`专业（盘口在左）`,
    () => t`左边盘口、深度曲线与成交，中间图表，右边下单面板，底栏账户与交易日志`,
    () => column(0.72, row(0.2, book(), row(0.75, cell('chart'), cell('orderTicket'))), account()),
  ),
  exchange(
    'crypto-pro-right',
    () => t`专业（盘口在右）`,
    () => t`左边下单面板，中间图表，右边盘口、深度曲线与成交，底栏账户与交易日志`,
    () => column(0.72, row(0.8, row(0.25, cell('orderTicket'), cell('chart')), book()), account()),
  ),
  // 照 TradingView 新版交易界面（用户 2026-12-17 截图）：右边的下单与市场深度页签旁加上累计深度曲线，
  // 底栏是仓位、订单、账户与交易日志（它的账户管理器；交易日志的统计页是它的 Analytics）
  exchange(
    'crypto-kline',
    () => t`K 线交易`,
    () => t`一张大图表，右边下单、市场深度与深度曲线，底栏账户与交易日志`,
    () => column(0.72, row(0.78, cell('chart'), cell('orderTicket', 'dom', 'depthChart')), account()),
  ),
  exchange(
    'crypto-4-charts',
    () => t`4 图`,
    () => t`2×2 四张图表，同在联动组 A，各自切周期`,
    () => column(0.5, row(0.5, cell('chart'), cell('chart')), row(0.5, cell('chart'), cell('chart'))),
  ),
]

/** 规格的分割树（格子用阅读顺序编号）：跟 workspace-spec.ts 的 buildLayout 一样，没写 ratio 的是对半分。 */
function specTree(layout: LayoutSpec, nextId: () => string): SplitNode {
  if ('panels' in layout) return { kind: 'pane', instanceId: nextId() }
  const ratio = layout.ratio ?? 0.5
  return {
    kind: 'split',
    axis: layout.split,
    ratio,
    defaultRatio: ratio,
    children: [specTree(layout.children[0], nextId), specTree(layout.children[1], nextId)],
  }
}

/** 模板缩略图的格子（单位正方形里的比例，阅读顺序）：直接由规格的分割树算，跟「布局」菜单的预设图标同一个算法（split-tree.ts 的 splitCells）。 */
export function specCells(spec: WorkspaceSpec): CellRect[] {
  let index = 0
  return splitCells(specTree(spec.layout, () => `c${index++}`))
}

/** 沿用已有格子的编号和面板实例，只按交易模板分格。 */
export function tradingDeskTree(
  ids: readonly [side: string, chart: string, ticket: string, account: string],
): SplitNode {
  let index = 0
  return specTree(wideDeskLayout(), () => ids[index++])
}

// #3527：仓位簿和成交、委托表各占一行，沿用工作台页签和表内滚动。
function today(): WorkspaceSpec {
  const view = (kind: PanelKind, title: string) => ({ kind, title, group: 'A' as const, settings: { todayView: true } })
  return {
    name: t`今天`,
    layout: column(
      0.31,
      cell('today'),
      column(
        0.36,
        row(
          0.31,
          { panels: [view('inbox', t`要我处理的`)] },
          row(0.44, { panels: [view('journal', t`谁赚谁亏`)] }, { panels: [view('news', t`今天的消息`)] }),
        ),
        column(
          0.5,
          { panels: [{ ...view('positions', t`持仓与风险`), settings: { todayView: true, view: 'symbolAccount' } }] },
          { panels: [view('trades', t`今日成交`), view('orders', t`今日委托`)] },
        ),
      ),
    ),
  }
}

export const WORKSPACE_TEMPLATES: readonly WorkspaceTemplate[] = [
  {
    id: 'today',
    group: 'trading',
    name: () => t`今天`,
    description: () => t`看今天的盈亏、成交、持仓风险、相关消息和待办`,
    spec: today,
  },
  // 「通用」组按任务排：监控在前，交易其次（#2355）。
  {
    id: 'monitor',
    group: 'general',
    name: () => t`监控`,
    description: () => t`运行中心、收件箱、账户面板、一张小图表：先看系统怎么样、哪里要处理`,
    spec: monitor,
  },
  {
    id: 'trading-desk',
    group: 'general',
    name: tradingName,
    description: () => t`左上主图、左下账户，右上订单簿、逐笔交易与自选，右下下单`,
    spec: () => ({ name: tradingName(), layout: tradingDeskLayout() }),
  },
  {
    id: 'trading-desk-wide',
    group: 'general',
    name: wideDeskName,
    description: () => t`左侧切换自选与订单簿，中间主图可切换品种详情、深度曲线与逐笔成交，右侧下单，底部账户`,
    spec: () => ({ name: wideDeskName(), layout: wideDeskLayout() }),
  },
  {
    id: 'order-flow-trading',
    group: 'general',
    name: () => t`订单流交易`,
    description: () => t`足迹图、全高盘口和逐笔成交跟随同一品种，右下下单，左下查看账户与成交`,
    spec: () => ({
      name: t`订单流交易`,
      layout: row(
        0.49,
        column(
          0.72,
          { panels: [{ kind: 'chart', group: 'A', settings: { chartType: 'footprint', timeframe: 'M1' } }] },
          account(),
        ),
        row(
          0.55,
          { panels: [{ kind: 'dom', group: 'A', settings: { queueLayout: true, grouping: 10 } }] },
          column(0.43, cell('smartTape'), cell('orderTicket')),
        ),
      ),
    }),
  },
  {
    id: 'order-flow-desk',
    group: 'general',
    name: orderFlowName,
    description: () => t`左上可切换图表、深度曲线与自选，左下账户与交易日志，右侧订单簿内含 Delta 和 DOM`,
    spec: () => ({
      name: orderFlowName(),
      layout: row(0.7, column(0.58, cell('chart', 'depthChart', 'watchlist'), account()), cell('orderBook')),
    }),
  },
  {
    id: 'quant-research',
    group: 'general',
    name: () => t`量化研究`,
    description: () => t`图表与回测同屏，在脚本编辑器里研究策略，不挂载交易实例`,
    spec: () => ({
      name: t`量化研究`,
      layout: row(
        0.55,
        column(0.42, cell('chart'), alone('paramMap')),
        column(0.52, alone('backtest'), alone('editor')),
      ),
    }),
  },
  {
    id: 'strategy-run',
    group: 'general',
    name: () => t`策略运行`,
    description: () => t`按策略实例联动图表、持仓、订单和成交，切换查看账户、日志和下单面板`,
    spec: strategyRun,
  },
  ...BUILT_IN_BOARDS.map((item): WorkspaceTemplate => ({
    id: item.id,
    group: item.group,
    name: () => templateName(item.id, item.name),
    description: () => item.description,
    spec: () => board(item.id),
  })),
  {
    id: 'cn-watch',
    group: 'live',
    name: () => t`个股盯盘`,
    description: () => t`自选候选列表、主图、品种详情在同一联动组：点一行，图与详情一起换`,
    spec: watch,
  },
  {
    // 编号不能叫 cn-review：看板预设「盘前盘中盘后」（board.ts）已经占了这个编号（#2363），上面的 BUILT_IN_BOARDS.map 把它也登记成模板。
    id: 'cn-daily-review',
    group: 'after',
    name: () => t`每日复盘`,
    description: () => t`左边放热点概览等，右边放个股分时和日线；点左边的票或板块，右边跟着换，换交易日整页跟着换`,
    spec: review,
  },
  {
    id: 'cn-compare',
    group: 'after',
    name: () => t`多股同屏`,
    description: () => t`上证指数、创业板指、科创 50 三张图表并排，各自换品种与周期`,
    spec: compare,
  },
  ...CRYPTO_TEMPLATES,
]

// ---- 我的模板（#2279）----
// 工作区标签右键「存为模板…」把这个工作区存进个人偏好（跟目标组合、筛选方案同一份存档，决策记录 0022），出现在「从模板新建」最前面的「我的模板」组。
// 跟 #726「新标签从已存布局起」是同一件事，这里先做最小的：存、列、建、删。存下的是一份只有这个工作区的导出文件（跟「工作区管理 › 导出」同一种格式），
// 建的时候走导入那条路（面板换新 id），所以格子、面板、设置、联动组、同步开关、市场都跟原来一样。画图、白板内容与回放会话是内容不是布局，不存；原工作区的布局来源（origin）也不存。

/** 最多存几份：跟同类个人存档一致（筛选方案 kit/screens.ts 的 MAX_SCREENS、回放模板 connections/replay.ts 的 MAX_REPLAY_TEMPLATES 都是 50）。 */
export const MAX_MY_TEMPLATES = 50
export const MAX_MY_TEMPLATE_NAME = 64
/**
 * 一份模板最多多少个 UTF-16 字符（比的是 workspace.length）。推导（#2279 主会话定）：Chrome 每个源的 localStorage 约 5M 个 UTF-16 字符；
 * 模板最多占五分之一，即 1M 个字符，除以 50 份，每份 20_000。实测一份 4 格模板 2100 字符，留了约 10 倍余量。
 */
const MAX_MY_TEMPLATE_CHARS = 20_000

export type MyTemplateAction =
  | { type: 'save'; name: string; workspace: ConsoleWorkspace }
  | { type: 'remove'; id: string }

const isName = (name: unknown): name is string =>
  typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= MAX_MY_TEMPLATE_NAME

function snapshot(workspace: ConsoleWorkspace): string {
  // origin 不存：从这份模板建的工作区，来源是这份模板本身（createWorkspaceFromTemplate 记下），不是原工作区的来源。
  const { autoName: _auto, favorite: _star, openedAt: _opened, replay: _replay, origin: _origin, ...rest } = workspace
  const layout = structuredClone(workspace.layout)
  layout.panes = layout.panes.map((pane) => ({
    ...pane,
    widgets: pane.widgets.map(({ drawings: _drawings, board: _board, ...widget }) => widget),
  }))
  return serializeWorkspaceState({
    version: WORKSPACE_VERSION,
    activeWorkspaceId: workspace.id,
    workspaces: [{ ...rest, layout }],
  })
}

/** 我的模板的增删（纯函数）：存（名字 1 到 64 个字，不重名，满了不存）、删。 */
export function applyMyTemplateAction(
  list: readonly MyWorkspaceTemplate[],
  action: MyTemplateAction,
  newId: () => string,
): { ok: true; list: MyWorkspaceTemplate[]; id?: string } | { ok: false; message: string } {
  if (action.type === 'remove') return { ok: true, list: list.filter((item) => item.id !== action.id) }
  if (!isName(action.name)) return { ok: false, message: t`名字要是 1 到 ${MAX_MY_TEMPLATE_NAME} 个字` }
  const name = action.name.trim()
  if (list.some((item) => item.name === name)) return { ok: false, message: t`已经有叫「${name}」的模板` }
  if (list.length >= MAX_MY_TEMPLATES)
    return { ok: false, message: t`模板满了（最多 ${MAX_MY_TEMPLATES} 份），先删几份` }
  const workspace = snapshot(action.workspace)
  if (workspace.length > MAX_MY_TEMPLATE_CHARS) return { ok: false, message: t`这个工作区太大，存不成模板` }
  const id = newId()
  return { ok: true, list: [...list, { id, name, workspace }], id }
}

/** 偏好存档里读出来的我的模板：形状不对的丢掉，不拦整份偏好。工作区本身到用的时候才解码（myTemplateWorkspace）。 */
export function decodeMyTemplates(value: unknown): MyWorkspaceTemplate[] {
  if (!Array.isArray(value)) return []
  const out: MyWorkspaceTemplate[] = []
  for (const item of value.slice(0, MAX_MY_TEMPLATES) as Partial<MyWorkspaceTemplate>[]) {
    if (
      !item ||
      !validId(item.id) ||
      out.some((seen) => seen.id === item.id) ||
      !isName(item.name) ||
      typeof item.workspace !== 'string' ||
      item.workspace.length > MAX_MY_TEMPLATE_CHARS
    )
      continue
    out.push({ id: item.id, name: item.name.trim(), workspace: item.workspace })
  }
  return out
}

/** 模板里存的工作区；读不出来（存档格式变了）是 null，菜单里不列它。 */
export function myTemplateWorkspace(template: MyWorkspaceTemplate): ConsoleWorkspace | null {
  return decodeWorkspaceState(template.workspace)?.workspaces[0] ?? null
}
