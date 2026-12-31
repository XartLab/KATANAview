// SPDX-License-Identifier: AGPL-3.0-only
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { ReactCatalogComponent } from '@a2ui/react/v0_9'
import { describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import type { Related } from './adapters/board-focus'
import { checkDefinition, COMPONENT_NAMES } from './definition'
import { CATALOG_ID, channelLabel, createKatanaCatalog, defaultSummary, tableOf } from './katana-catalog'
import { bindKitData } from './kit-data'
import { BUILT_IN_TOOLS } from './tools'

const env = { source: () => null, link: () => {}, dataset: () => null }

describe('katana 目录', () => {
  it('组件与函数的名单', () => {
    const catalog = createKatanaCatalog(env)
    expect([...catalog.components.keys()]).toEqual(COMPONENT_NAMES)
    expect([...catalog.functions.keys()]).toEqual([
      'quote',
      'closes',
      'stats',
      'sessionStats',
      'technicalRating',
      'query',
      'returns',
      'volatility',
      'maxDrawdown',
      'correlation',
      'last',
      'change',
      'transform',
      'field',
      'link',
    ])
  })

  it('能生成给 Agent 看的目录说明（同一份目录）', () => {
    const schema = createKatanaCatalog(env).catalogSchema as {
      components?: Record<string, unknown>
      functions?: Record<string, unknown>
    }
    expect(Object.keys(schema.components ?? {})).toEqual(COMPONENT_NAMES)
    expect(JSON.stringify(schema)).toContain('数，必须来自平台函数，不许写死')
  })

  it('内置工具都过得了校验、处理器收得下', () => {
    for (const tool of BUILT_IN_TOOLS) {
      const kit = bindKitData(tool.definition.components)
      expect(checkDefinition(tool.definition, COMPONENT_NAMES)).toEqual({ ok: true, definition: tool.definition })
      const processor = new MessageProcessor<ReactCatalogComponent>([createKatanaCatalog(env)], undefined, {
        version: '1.0',
      })
      expect(() =>
        processor.processMessages([
          {
            version: '1.0',
            createSurface: {
              surfaceId: tool.id,
              catalogId: CATALOG_ID,
              components: kit.components,
              dataModel: { ...tool.definition.dataModel, _kit: kit.slots },
            },
          },
        ]),
      ).not.toThrow()
      expect(processor.model.surfacesMap.get(tool.id)).toBeDefined()
    }
  })

  it('函数的参数不对时处理器直接拒绝（所以要一条一条交）', () => {
    const processor = new MessageProcessor<ReactCatalogComponent>([createKatanaCatalog(env)], undefined, {
      version: '1.0',
    })
    const components = [
      {
        id: 'root',
        component: 'Readout',
        label: 'x',
        value: { '@call': 'quote', args: { symbol: 'A.SIM', field: 'nope' } },
      },
    ]
    expect(() =>
      processor.processMessages([
        { version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components } },
      ]),
    ).toThrow()
  })

  it('link 只在用户点了以后才调：处理消息时不会被调到', () => {
    const link = vi.fn()
    const processor = new MessageProcessor<ReactCatalogComponent>(
      [createKatanaCatalog({ source: () => null, link, dataset: () => null })],
      undefined,
      { version: '1.0' },
    )
    const components = [
      {
        id: 'root',
        component: 'Button',
        label: '看',
        action: { functionCall: { '@call': 'link', args: { symbol: 'A.SIM' } } },
      },
    ]
    processor.processMessages([
      { version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components } },
    ])
    expect(link).not.toHaveBeenCalled()
  })
})

describe('分析组件的读屏名与工具条字随界面语言变', () => {
  it('英文界面下联动读屏名、分布柱汇总写英文', async () => {
    try {
      await activateLocale('en')
      expect(channelLabel(i18n, 'symbol', 'XAU')).toBe('Switch linked group to XAU')
      expect(defaultSummary(i18n).map((item) => item.label)).toEqual(['Down', 'Flat', 'Up'])
    } finally {
      await activateLocale('zh-CN')
    }
    expect(channelLabel(i18n, 'symbol', 'XAU')).toBe('在联动组里换到 XAU')
  })
})

describe('只列前几行的表', () => {
  const rows = ['A', 'B', 'C', 'D'].map((symbol, at) => ({ symbol, theme: `题材${symbol}`, change: 9 - at }))
  const props = { rows: { rows, asOf: 0 }, sortBy: 'change', descending: true, limit: 2 }
  const symbols = (table: ReturnType<typeof tableOf>) => table.rows.map((row) => row.symbol)
  const only = (symbol: string): Related => {
    const own = (item: unknown) => (item as { symbol?: unknown }).symbol === symbol
    return {
      dim: (item) => !own(item),
      first: (items, of) => [...items.filter((item) => own(of(item))), ...items.filter((item) => !own(of(item)))],
      mark: () => ({}),
    }
  }

  it('看板选中了题材：先把有关的排到前面再截，不然截掉的正好是它（#3124）', () => {
    expect(symbols(tableOf(props))).toEqual(['A', 'B'])
    expect(symbols(tableOf(props, only('D')))).toEqual(['D', 'A'])
  })

  it('一行一个题材的表：选中的那个排在后面，换到最前面再截', () => {
    const focus = { field: 'theme', name: '题材D' } as Parameters<typeof tableOf>[2]
    expect(symbols(tableOf(props, undefined, focus))).toEqual(['A', 'B'])
    expect(symbols(tableOf(props, { ...only(''), first: (items) => items }, focus))).toEqual(['D', 'A'])
  })
})
