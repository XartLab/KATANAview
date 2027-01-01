// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { findOverlaySpec } from '@katanaview/chart'
import { HOTKEYS } from '../../../hotkeys/hotkey-table'
import { catalogs } from '../../../i18n/i18n'
import {
  ALL_DRAWING_TOOLS,
  CURSOR_GROUP,
  DRAWING_GROUPS,
  hotkeyDrawTool,
  MEASURE_GROUP,
  toolIcon,
  type DrawingTool,
  visibleTools,
} from './drawings'
import { placementHint } from './placement-hint'

// 绘图栏的清单（#1037）：每个有 kind 的工具都是引擎里有的种类，id 不重复，一个 kind 只出现一次，
// 手绘（按住画）与变长折线（双击结束）只许是画笔、荧光笔、折线、路径、Ghost feed 这五种（#1056）；文字、图片、表格由 #1038 的行内编辑框与对话框接，只许在「文本」组里。

const withKind = ALL_DRAWING_TOOLS.filter((tool) => tool.kind)

describe('绘图栏清单', () => {
  it('每个 kind 都在引擎的 OVERLAY_SPECS 里', () => {
    for (const tool of withKind) expect(findOverlaySpec(tool.kind!), tool.id).toBeDefined()
  })

  it('id 不重复（含光标组），一个 kind 只出现一次', () => {
    const ids = [...CURSOR_GROUP.tools, ...ALL_DRAWING_TOOLS].map((tool) => tool.id)
    expect(new Set(ids).size).toBe(ids.length)
    // 唯一的例外：图标、表情、贴图三个入口都画 font-icon（照 OpenTrader，差别只在字形面板先开哪一页，#1041）。
    const kinds = withKind.filter((tool) => tool.kind !== 'font-icon').map((tool) => tool.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(withKind.filter((tool) => tool.kind === 'font-icon').map((tool) => tool.id)).toEqual([
      'icon',
      'emoji',
      'sticker',
    ])
  })

  it('手绘、变长的种类是画笔、荧光笔、折线、路径、Ghost feed，放在形状组与预测组；没有没 kind 的旧项', () => {
    const gestural = withKind.filter((tool) => {
      const spec = findOverlaySpec(tool.kind!)!
      return spec.freehand || spec.variableLength
    })
    expect(gestural.map((tool) => String(tool.kind)).sort((a, b) => a.localeCompare(b))).toEqual([
      'brush',
      'ghost-feed',
      'highlighter',
      'path',
      'polyline',
    ])
    const groupOf = (kind: string) => DRAWING_GROUPS.find((group) => group.tools.some((tool) => tool.kind === kind))?.id
    expect(['brush', 'highlighter', 'path', 'polyline'].map(groupOf)).toEqual(['shapes', 'shapes', 'shapes', 'shapes'])
    expect(groupOf('ghost-feed')).toBe('forecast')
    expect(DRAWING_GROUPS.some((group) => group.id === 'freehand')).toBe(false)
    expect(ALL_DRAWING_TOOLS.filter((tool) => !tool.kind).map((tool) => tool.id)).not.toContain('brush')
  })

  it('落点提示：画笔类按住拖，变长的双击结束，其余单击落点', () => {
    expect(placementHint('brush')).toBe('按住拖动画')
    expect(placementHint('highlighter')).toBe('按住拖动画')
    for (const kind of ['polyline', 'path', 'ghost-feed'] as const) expect(placementHint(kind)).toContain('双击结束')
    expect(placementHint('trend-line')).toBe('单击图表落点')
  })

  it('文字、图片、表格只在「文本」组里', () => {
    const annotation = new Set(DRAWING_GROUPS.find((group) => group.id === 'text')!.tools)
    for (const tool of withKind) {
      const spec = findOverlaySpec(tool.kind!)!
      if (annotation.has(tool)) continue
      expect(spec.textEditable ?? false, tool.id).toBe(false)
      expect(['image', 'table'], tool.id).not.toContain(tool.kind)
    }
    const kinds = [...annotation].map((tool) => tool.kind)
    expect(kinds).toEqual(
      expect.arrayContaining(['text', 'note', 'callout', 'comment', 'pin', 'signpost', 'price-note', 'table', 'image']),
    )
  })

  it('同一组里小节连在一起', () => {
    for (const group of [...DRAWING_GROUPS, MEASURE_GROUP]) {
      const titles = group.tools.map((tool) => tool.section).filter((title, at, all) => title !== all[at - 1])
      expect(new Set(titles).size, group.id).toBe(titles.length)
    }
  })
})

// 每个工具一个自己的图标（#721）：浮层、收藏条、组按钮都按工具画图标，两个工具共用一个就分不出来。
// 组件相同（含 lucide 的别名，别名就是同一个组件）和画出来一样（自己画的图形撞了）都算重复。
describe('绘图工具的图标', () => {
  const tools = [...CURSOR_GROUP.tools, ...ALL_DRAWING_TOOLS]
  const drawn = (id: string) => renderToStaticMarkup(createElement(toolIcon(id))).replace(/ class="[^"]*"/, '')

  it('每个工具都有图标，toolIcon 给的就是它自己的', () => {
    for (const tool of tools) {
      expect(tool.icon, tool.id).toBeTruthy()
      expect(toolIcon(tool.id), tool.id).toBe(tool.icon)
    }
  })

  it('任意两个工具的图标组件不同，画出来的图形也不同', () => {
    // 按 key 分堆，返回撞在一起的工具 id（应为空）。
    const clashes = (key: (tool: DrawingTool) => unknown) => {
      const piles = new Map<unknown, string[]>()
      for (const tool of tools) piles.set(key(tool), [...(piles.get(key(tool)) ?? []), tool.id])
      return [...piles.values()].filter((ids) => ids.length > 1)
    }
    expect(clashes((tool) => tool.icon)).toEqual([])
    expect(clashes((tool) => drawn(tool.id))).toEqual([])
  })
})

describe('绘图栏列哪些工具（#722）', () => {
  it('正式构建每个工具都有 kind（或是面板自己处理的），不留空组；画得了的一个不少', () => {
    const prod = visibleTools(true)
    const tools = prod.flatMap((group) => group.tools)
    for (const tool of tools) expect(tool.kind ?? tool.overlay, tool.id).toBeDefined()
    for (const group of prod) expect(group.tools.length, group.id).toBeGreaterThan(0)
    // 画得了的（有 kind）一个不少，再加面板自己处理的（框选放大，#1228）
    expect(tools.map((tool) => tool.id)).toEqual(
      ALL_DRAWING_TOOLS.filter((tool) => tool.kind || tool.overlay).map((tool) => tool.id),
    )
    expect(tools.map((tool) => tool.id)).toContain('zoom-in')
  })

  it('开发构建照旧全列，含没有 kind 的工具（菜单里标「未实装」）', () => {
    const dev = visibleTools(false)
    expect(dev.map((group) => group.id)).toEqual([...DRAWING_GROUPS, MEASURE_GROUP].map((group) => group.id))
    expect(dev.flatMap((group) => group.tools).some((tool) => !tool.kind)).toBe(true)
  })
})

describe('快捷键选绘图工具（#1284）', () => {
  // 「功能不在就会失败」：把 hotkeyDrawTool 里的 visibleTools 过滤去掉（只剥前缀），第一条立刻红。
  // 正式构建藏起来的是没有 kind、也不是面板自己处理的工具（框选放大没有 kind，照样列，见上面 #722 那组）。
  const hidden = ALL_DRAWING_TOOLS.filter((tool) => !tool.kind && !tool.overlay)

  it('正式构建：每个没有 kind 的（藏起来的）工具，快捷键都选不中', () => {
    expect(hidden.length).toBeGreaterThan(0)
    for (const tool of hidden) expect(hotkeyDrawTool(`chart.draw.${tool.id}`, true), tool.id).toBeNull()
  })

  it('开发构建照旧选得中；画得了的工具两种构建都选得中，快捷键表里的绘图键正式构建都有效', () => {
    for (const tool of hidden) expect(hotkeyDrawTool(`chart.draw.${tool.id}`, false)).toBe(tool.id)
    for (const tool of ALL_DRAWING_TOOLS.filter((item) => item.kind || item.overlay)) {
      expect(hotkeyDrawTool(`chart.draw.${tool.id}`, true)).toBe(tool.id)
      expect(hotkeyDrawTool(`chart.draw.${tool.id}`, false)).toBe(tool.id)
    }
    const drawKeys = HOTKEYS.filter((hotkey) => hotkey.id.startsWith('chart.draw.'))
    expect(drawKeys.length).toBeGreaterThan(0)
    for (const hotkey of drawKeys)
      expect(hotkeyDrawTool(hotkey.id, true), hotkey.id).toBe(hotkey.id.slice('chart.draw.'.length))
  })

  it('不是绘图动作、不认识的工具：null', () => {
    expect(hotkeyDrawTool(null, false)).toBeNull()
    expect(hotkeyDrawTool('chart.indicators', false)).toBeNull()
    expect(hotkeyDrawTool('chart.draw.no-such-tool', false)).toBeNull()
  })
})

// 切到英文后组名、小节、提示读英文（显式 id 的文案，en.po 里的译文）；中文仍是源文。
describe('绘图工具的搜索别名', () => {
  it('换名前的旧名挂在工具上，搜得到（#1525）', () => {
    const byId = (id: string) => ALL_DRAWING_TOOLS.find((tool) => tool.id === id)
    expect(byId('note')?.aliases).toContain('便签')
    expect(byId('callout')?.aliases).toContain('标注气泡')
    expect(byId('market-profile')?.aliases).toContain('Market Profile 与 TPO')
  })
})

describe('绘图栏切到英文', () => {
  beforeAll(() => catalogs.activate('en'))
  afterAll(() => catalogs.activate('zh-CN'))

  it('组名、小节、落点提示显示英文', () => {
    expect(DRAWING_GROUPS[0].title()).toBe('Lines · Channels')
    expect(DRAWING_GROUPS[0].tools[0].section?.()).toBe('Lines')
    expect(MEASURE_GROUP.title()).toBe('Measurers')
    expect(placementHint('brush')).toBe('Hold and drag to draw')
    expect(placementHint('trend-line')).toBe('Click the chart to place')
  })
})
