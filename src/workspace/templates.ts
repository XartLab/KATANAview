// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { BUILT_IN_BOARDS, type BoardGroup } from '../analysis/board'
import type { MarketScope } from '../panels/catalog'
import type { WorkspaceSpec } from './workspace-spec'

// 工作区模板（决策记录 0001：工作区是模板，不是固定标签）：新建工作区时可以选一份，按它搭好分格、每格的面板与联动组。
// 模板就是一份工作区规格（workspace-spec.ts，跟 Agent 交整个工作区用的是同一种东西），所以搭出来的工作区跟手工搭的没有区别，随便改。
// A 股的模板照复盘吧的页面分组（#782 起头，#1801 补齐；用户 2026-11-12：「他的还有很多模板，我们先都整合出来」）：
// 看板类的每份内置看板（analysis/board.ts 的 BUILT_IN_BOARDS）是一份模板；「多股同屏」是几张图表并排，不是看板。

export type WorkspaceTemplate = {
  id: string
  /** 模板菜单里归在哪一组（analysis/board.ts 的 BOARD_GROUPS）。 */
  group: BoardGroup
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

/**
 * 新标签按工作区的市场范围搭什么首屏（#2236，用户 2026-11-21：A 股是盯盘分析终端，不做交易）：A 股进门先看全市场，不是订单簿。
 * 目前取「A 股盘面」（市场状态、板块热度、连板梯队、宽度、榜单、异动）；#2194 的「题材涨停」首屏合进来后，把这一条换成它的编号。
 * 没写的市场仍是空白新标签；交易布局留在模板菜单里（trading-desk）。
 */
export const DEFAULT_TEMPLATE: Partial<Record<MarketScope, string>> = { cn: 'cn-overview' }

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
    id: 'cn-compare',
    group: 'after',
    name: () => t`多股同屏`,
    description: () => t`上证指数、创业板指、科创 50 三张图表并排，各自换品种与周期`,
    spec: compare,
  },
]
