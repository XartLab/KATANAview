import { describe, expect, it } from 'vite-plus/test'
import { HOTKEYS } from '../hotkeys/hotkey-table'
import { CATALOG, type CatalogItem } from './catalog'
import {
  PANEL_HOTKEYS,
  panelHotkeyId,
  panelMenuColumns,
  panelMenuGroups,
  panelOfHotkey,
  type PanelMenuGroup,
} from './panel-menu'

const all = () => true
const group = (name: PanelMenuGroup['name'], count: number): PanelMenuGroup => ({
  name,
  items: Array.from({ length: count }, (_, index) => ({ kind: `${name}${index}` }) as CatalogItem),
})

describe('面板菜单的分组', () => {
  it('按用途分组，组的先后是 工具 → 列表 → 订单流 → 交易 → 组合与风险 → 统计 → …；组内先后就是目录里的先后', () => {
    const groups = panelMenuGroups('all', all)
    expect(groups.map((entry) => entry.name)).toEqual([
      '工具',
      '列表',
      '订单流',
      '交易',
      '组合与风险',
      '统计',
      '研究',
      '量化',
      'OpenAlice',
      'A 股',
    ])
    // 资产管理单独一层（PRD 的「构建 / 风险」）：风险与再平衡不放进「交易」。
    const kinds = (name: string) => groups.find((entry) => entry.name === name)!.items.map((item) => item.kind)
    expect(kinds('组合与风险')).toEqual(['riskManager', 'riskBoard', 'rebalanceDesk'])
    expect(kinds('交易')).toEqual([
      'orderTicket',
      'replayTrading',
      'accounts',
      'positions',
      'orders',
      'trades',
      'journal',
      'copyTrading',
    ])
    expect(groups.find((entry) => entry.name === '订单流')!.items.map((item) => item.name)).toEqual([
      '市场深度',
      '智能磁带',
      '买卖价成交带',
      '所有价格',
      '订单簿 Delta',
      '成交与强平',
    ])
  })

  it('未实装的不出现，整组都没实装的整组不出现', () => {
    const built = new Set(['chart', 'dom', 'positions'])
    const groups = panelMenuGroups('all', (kind) => built.has(kind))
    expect(groups.map((entry) => [entry.name, entry.items.map((item) => item.kind)])).toEqual([
      ['工具', ['chart']],
      ['订单流', ['dom']],
      ['交易', ['positions']],
    ])
    expect(panelMenuGroups('all', () => false)).toEqual([])
  })

  it('按工作区的市场裁剪：A 股工作区没有加密专属的，加密工作区没有 A 股那组', () => {
    const kinds = (market: Parameters<typeof panelMenuGroups>[0]) =>
      panelMenuGroups(market, all).flatMap((entry) => entry.items.map((item) => item.kind))
    expect(kinds('cn')).not.toContain('tradesLiquidations')
    expect(kinds('cn')).toContain('cnLimitLadder')
    expect(kinds('crypto')).toContain('tradesLiquidations')
    expect(panelMenuGroups('crypto', all).map((entry) => entry.name)).not.toContain('A 股')
  })
})

describe('面板菜单分两列', () => {
  it('保持组的先后，切在让较高的一列最矮的地方', () => {
    // 权重 = 条数 + 1.4：5 / 3 / 7 / 8 / 4 / 2 → 6.4 4.4 8.4 9.4 5.4 3.4，总 37.4；切在第 3 组后 19.2 | 18.2
    const groups = [
      group('工具', 5),
      group('列表', 3),
      group('订单流', 7),
      group('交易', 8),
      group('统计', 4),
      group('研究', 2),
    ]
    const [left, right] = panelMenuColumns(groups)
    expect(left.map((entry) => entry.name)).toEqual(['工具', '列表', '订单流'])
    expect(right.map((entry) => entry.name)).toEqual(['交易', '统计', '研究'])
  })

  it('只有一组是一列，没有是零列；多于一组总是两列都不空', () => {
    expect(panelMenuColumns([])).toEqual([])
    expect(panelMenuColumns([group('工具', 3)])).toHaveLength(1)
    const two = panelMenuColumns([group('工具', 30), group('列表', 1)])
    expect(two.map((column) => column.length)).toEqual([1, 1])
  })

  it('不丢组、不重复、顺序不变', () => {
    const groups = panelMenuGroups('all', all)
    expect(panelMenuColumns(groups).flat()).toEqual(groups)
  })
})

describe('面板的快捷键', () => {
  it('每个有键的面板在目录里，对应的动作在快捷键表里、默认键是 Alt+Shift+字母', () => {
    const ids = new Set<string>(HOTKEYS.map((def) => def.id))
    for (const [kind, id] of Object.entries(PANEL_HOTKEYS)) {
      expect(
        CATALOG.some((item) => item.kind === kind),
        kind,
      ).toBe(true)
      expect(ids.has(id), id).toBe(true)
      expect(HOTKEYS.find((def) => def.id === id)!.keys[0]).toMatch(/^Alt\+Shift\+[A-Z]$/)
    }
  })

  it('快捷键表里每个「打开面板」的动作都有面板认领，反查得回来', () => {
    for (const def of HOTKEYS.filter((entry) => entry.id.startsWith('panel.open.')))
      expect(panelOfHotkey(def.id), def.id).toBe(def.id.slice('panel.open.'.length))
    expect(panelHotkeyId('chart')).toBe('panel.open.chart')
    expect(panelHotkeyId('heatmap')).toBeUndefined()
    expect(panelOfHotkey('workspace.next')).toBeUndefined()
  })
})
