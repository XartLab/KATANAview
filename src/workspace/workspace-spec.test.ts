// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import type { PanelInstance } from '../panels/kit/types'
import { buildLayout, parseWorkspaceSpec, type WorkspaceSpec } from './workspace-spec'

beforeAll(() => activateLocale('zh-CN'))

/** 「帮我搭一个复盘台」：左边自选，右边上图表下盘口，三格同一联动组。 */
const DESK: WorkspaceSpec = {
  name: '复盘台',
  layout: {
    split: 'row',
    ratio: 0.25,
    children: [
      { panels: [{ kind: 'watchlist', group: 'A' }] },
      {
        split: 'column',
        children: [
          { panels: [{ kind: 'chart', group: 'A', symbol: 'BTCUSDT.BINANCE' }] },
          {
            panels: [
              { kind: 'dom', group: 'A' },
              { kind: 'smartTape', title: '成交' },
            ],
          },
        ],
      },
    ],
  },
  sync: { interval: true },
}

let next = 0
const make = (kind: string): PanelInstance => ({
  id: `w${++next}`,
  kind,
  symbol: null,
  group: null,
  config: { settings: {}, columns: {}, toolbar: {}, layers: [], template: null } as unknown as PanelInstance['config'],
})

describe('工作区规格', () => {
  it('合规的整份通过', () => {
    expect(parseWorkspaceSpec(DESK)).toEqual({ ok: true, spec: DESK })
  })

  it('同步开关认联动组的全部通道，板块与交易日也在内（#444）', () => {
    const spec = { ...DESK, sync: { sector: false, tradeDate: true } }
    expect(parseWorkspaceSpec(spec)).toEqual({ ok: true, spec })
  })

  it('不对的每一处都列出来，带位置', () => {
    const parsed = parseWorkspaceSpec({
      name: '',
      layout: {
        split: 'diagonal',
        ratio: 2,
        children: [
          { panels: [{ kind: 'nope' }, { kind: 'chart', group: 'Z' }] },
          {
            split: 'row',
            children: [
              { panels: [{ kind: 'chart', group: 'A', symbol: 'X' }] },
              { panels: [{ kind: 'dom', group: 'A', symbol: 'Y' }] },
            ],
          },
        ],
      },
      sync: { volume: true },
    })
    expect(parsed.ok).toBe(false)
    expect(parsed.ok ? [] : parsed.problems).toEqual([
      'name 要是 1 到 64 个字',
      'sync.volume 不认识，或者不是 true / false',
      'layout.split 是 row（左右分）或 column（上下分）',
      'layout.ratio 是第一格占的比例，0.1 到 0.9',
      'layout.children[0].panels[0].kind 没有这种面板：nope（可用的见 catalog()）',
      'layout.children[0].panels[1].group 是联动组 A、B、C、D 之一',
      'layout.children[1].children[1].panels[0].symbol 跟联动组 A 里别的面板不一样（X），同组只能看同一个品种',
    ])
  })

  it('格子太多、一格没有面板、分割不是两个孩子，都不过', () => {
    const many = Array.from({ length: 21 }).reduce<unknown>(
      (tree) => ({ split: 'row', children: [tree, { panels: [{ kind: 'chart' }] }] }),
      { panels: [{ kind: 'chart' }] },
    )
    expect(parseWorkspaceSpec({ layout: many })).toMatchObject({ ok: false, problems: ['最多 20 格，这份有 22 格'] })
    expect(parseWorkspaceSpec({ layout: { panels: [] } })).toMatchObject({ ok: false })
    expect(parseWorkspaceSpec({ layout: { split: 'row', children: [{ panels: [{ kind: 'chart' }] }] } })).toMatchObject(
      {
        ok: false,
        problems: ['layout.children 要正好两个'],
      },
    )
  })

  it('搭出来的布局：分割树照规格，一格多个面板是标签，联动组里没写品种的跟着同组写了的', () => {
    const layout = buildLayout(DESK, make)
    expect(layout.tree).toMatchObject({
      kind: 'split',
      axis: 'row',
      ratio: 0.25,
      children: [
        { kind: 'pane', instanceId: 'p1' },
        { kind: 'split', axis: 'column', ratio: 0.5, children: [{ instanceId: 'p2' }, { instanceId: 'p3' }] },
      ],
    })
    expect(
      layout.panes.map((pane) => pane.widgets.map((widget) => [widget.kind, widget.group, widget.symbol])),
    ).toEqual([
      [['watchlist', 'A', 'BTCUSDT.BINANCE']],
      [['chart', 'A', 'BTCUSDT.BINANCE']],
      [
        ['dom', 'A', 'BTCUSDT.BINANCE'],
        ['smartTape', null, null],
      ],
    ])
    expect(layout.panes[2].widgets[1].title).toBe('成交')
    expect(layout.focusedPaneId).toBe('p1')
  })
})
