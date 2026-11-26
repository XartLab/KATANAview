// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { BOARD_GROUPS, BUILT_IN_BOARDS, type BoardGroup } from '../analysis/board'
import { availableIn, type MarketScope, type PanelKind } from '../panels/catalog'
import type { MyWorkspaceTemplate } from '../panels/kit/host'
import {
  decodeWorkspaceState,
  serializeWorkspaceState,
  validId,
  WORKSPACE_VERSION,
  type ConsoleWorkspace,
} from './model'
import { splitCells, type CellRect, type SplitNode } from './split-tree'
import type { LayoutSpec, WorkspaceSpec } from './workspace-spec'

// 工作区模板（决策记录 0001：工作区是模板，不是固定标签）：新建工作区时可以选一份，按它搭好分格、每格的面板与联动组。
// 模板就是一份工作区规格（workspace-spec.ts，跟 Agent 交整个工作区用的是同一种东西），所以搭出来的工作区跟手工搭的没有区别，随便改。
// A 股的模板照复盘吧的页面分组（#782 起头，#1801 补齐；用户 2026-11-12：「他的还有很多模板，我们先都整合出来」）：
// 看板类的每份内置看板（analysis/board.ts 的 BUILT_IN_BOARDS）是一份模板；「多股同屏」是几张图表并排，不是看板。

// 交易所 · 加密货币一组（#2279）照 OKX 网页版「我的工作区 › 布局模板」（BTC/USDT 现货，未登录，2026-11-23 实操）：
// 标准、专业（左 / 右）、K 线交易、多图。它的期权布局没有收：目录里还没有期权 T 型报价面板，模板里不放「未实装」格。

export type TemplateGroup = BoardGroup | 'crypto'

/**
 * 「从模板新建」里的分组：A 股六组照复盘吧（analysis/board.ts 的 BOARD_GROUPS），交易所一组在后。
 * markets 是这一组对口的市场，跟面板目录的 markets 同一个意思（catalog.ts 的 availableIn），排序用。
 */
export const TEMPLATE_GROUPS: readonly { id: TemplateGroup; name: () => string; markets?: readonly MarketScope[] }[] = [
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

// 看板模板的工作区里就放这一个面板，进联动组 A（用户 2026-11-11 定：一个面板里的组件网格，不是七个面板各带一套头）。
const board = (id: string): WorkspaceSpec => ({
  name: BUILT_IN_BOARDS.find((item) => item.id === id)?.name,
  layout: { panels: [{ kind: 'analysis', board: id, group: 'A' }] },
})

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

// 交易布局（决策记录 2026-10-30 的首屏，#2236 起改成模板）：左边图表，右边自选、品种详情，右下一格叠着市场深度、仓位、订单、账户。七个面板同在联动组 A，
// 品种空着（没有连接时不放样本品种，决策记录 0009）。比例同 split-tree 的 createMarketHomeTree（图表 0.62，自选 0.26，详情 0.514）。
const tradingDesk = (): WorkspaceSpec => ({
  name: t`交易布局`,
  layout: {
    split: 'row',
    ratio: 0.62,
    children: [
      { panels: [{ kind: 'chart', group: 'A' }] },
      {
        split: 'column',
        ratio: 0.26,
        children: [
          { panels: [{ kind: 'watchlist', group: 'A' }] },
          {
            split: 'column',
            ratio: 0.514,
            children: [
              { panels: [{ kind: 'symbolDetails', group: 'A' }] },
              {
                panels: [
                  { kind: 'dom', group: 'A' },
                  { kind: 'positions', group: 'A' },
                  { kind: 'orders', group: 'A' },
                  { kind: 'accounts', group: 'A' },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
})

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

/**
 * 新标签按工作区的市场范围搭什么首屏（#2236，用户 2026-11-21：A 股是盯盘分析终端，不做交易）：A 股进门先看全市场，不是订单簿。
 * 目前取「A 股盘面」（市场状态、板块热度、连板梯队、宽度、榜单、异动）。#2194 做了「题材涨停」首屏（cn-theme-limit，在看板模板菜单里），默认首屏要不要换成它由用户定：换了以后所有从默认首屏进的浏览器测试都要跟着改。
 * 没写的市场仍是空白新标签；交易布局留在模板菜单里（trading-desk）。
 */
export const DEFAULT_TEMPLATE: Partial<Record<MarketScope, string>> = { cn: 'cn-overview' }

// 交易所模板的格子：面板都进联动组 A（换一处品种，整个工作区跟着换），品种空着，连上数据源后由图表空态的一键按钮选（同首屏默认工作区）。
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
// 盘口在上、成交在下；底栏是仓位、订单、账户三个页签。比例按 1440×900 摊的，不是从 OKX 量的。
const book = () => column(0.55, cell('dom'), cell('tradesLiquidations'))
const account = () => cell('positions', 'orders', 'accounts')
const exchange = (
  id: string,
  name: () => string,
  description: () => string,
  layout: () => LayoutSpec,
): WorkspaceTemplate => ({ id, group: 'crypto', name, description, spec: () => ({ name: name(), layout: layout() }) })

const CRYPTO_TEMPLATES: readonly WorkspaceTemplate[] = [
  exchange(
    'crypto-standard',
    () => t`标准`,
    () => t`左边自选，中间图表，右边盘口与成交，底栏仓位、订单、账户`,
    () => column(0.72, row(0.16, cell('watchlist'), row(0.74, cell('chart'), book())), account()),
  ),
  exchange(
    'crypto-pro-left',
    () => t`专业（盘口在左）`,
    () => t`左边盘口与成交，中间图表，右边下单面板，底栏仓位、订单、账户`,
    () => column(0.72, row(0.2, book(), row(0.75, cell('chart'), cell('orderTicket'))), account()),
  ),
  exchange(
    'crypto-pro-right',
    () => t`专业（盘口在右）`,
    () => t`左边下单面板，中间图表，右边盘口与成交，底栏仓位、订单、账户`,
    () => column(0.72, row(0.8, row(0.25, cell('orderTicket'), cell('chart')), book()), account()),
  ),
  exchange(
    'crypto-kline',
    () => t`K 线交易`,
    () => t`一张大图表，右边是下单面板`,
    () => row(0.78, cell('chart'), cell('orderTicket')),
  ),
  exchange(
    'crypto-4-charts',
    () => t`4 图`,
    () => t`2×2 四张图表，同在联动组 A，各自切周期`,
    () => column(0.5, row(0.5, cell('chart'), cell('chart')), row(0.5, cell('chart'), cell('chart'))),
  ),
]

/** 规格的分割树（格子用阅读顺序编号）：跟 workspace-spec.ts 的 buildLayout 一样，没写 ratio 的是对半分。 */
function specTree(layout: LayoutSpec, next = { n: 0 }): SplitNode {
  if ('panels' in layout) return { kind: 'pane', instanceId: `c${next.n++}` }
  const ratio = layout.ratio ?? 0.5
  return {
    kind: 'split',
    axis: layout.split,
    ratio,
    defaultRatio: ratio,
    children: [specTree(layout.children[0], next), specTree(layout.children[1], next)],
  }
}

/** 模板缩略图的格子（单位正方形里的比例，阅读顺序）：直接由规格的分割树算，跟「布局」菜单的预设图标同一个算法（split-tree.ts 的 splitCells）。 */
export const specCells = (spec: WorkspaceSpec): CellRect[] => splitCells(specTree(spec.layout))

export const WORKSPACE_TEMPLATES: readonly WorkspaceTemplate[] = [
  {
    id: 'trading-desk',
    group: 'general',
    name: () => t`交易布局`,
    description: () => t`图表、自选、品种详情，右下一格叠着市场深度、仓位、订单、账户`,
    spec: tradingDesk,
  },
  ...BUILT_IN_BOARDS.map((item): WorkspaceTemplate => ({
    id: item.id,
    group: item.group,
    name: () => item.name,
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
