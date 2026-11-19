// SPDX-License-Identifier: AGPL-3.0-only
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { checkDefinition, COMPONENT_NAMES } from './definition'
import { CATALOG_ID, channelLabel, createKatanaCatalog, defaultSummary, treemapLabels } from './katana-catalog'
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
      expect(checkDefinition(tool.definition, COMPONENT_NAMES)).toEqual({ ok: true, definition: tool.definition })
      const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
        version: 'v1.0',
      })
      expect(() =>
        processor.processMessages([
          {
            version: 'v1.0',
            createSurface: {
              surfaceId: tool.id,
              catalogId: CATALOG_ID,
              components: tool.definition.components,
              dataModel: tool.definition.dataModel,
            },
          },
        ]),
      ).not.toThrow()
      expect(processor.model.surfacesMap.get(tool.id)).toBeDefined()
    }
  })

  it('函数的参数不对时处理器直接拒绝（所以要一条一条交）', () => {
    const processor = new MessageProcessor<ReactComponentImplementation>([createKatanaCatalog(env)], undefined, {
      version: 'v1.0',
    })
    const components = [
      {
        id: 'root',
        component: 'Readout',
        label: 'x',
        value: { call: 'quote', args: { symbol: 'A.SIM', field: 'nope' } },
      },
    ]
    expect(() =>
      processor.processMessages([
        { version: 'v1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components } },
      ]),
    ).toThrow()
  })

  it('link 只在用户点了以后才调：处理消息时不会被调到', () => {
    const link = vi.fn()
    const processor = new MessageProcessor<ReactComponentImplementation>(
      [createKatanaCatalog({ source: () => null, link, dataset: () => null })],
      undefined,
      { version: 'v1.0' },
    )
    const components = [
      {
        id: 'root',
        component: 'Button',
        label: '看',
        action: { functionCall: { call: 'link', args: { symbol: 'A.SIM' } } },
      },
    ]
    processor.processMessages([
      { version: 'v1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components } },
    ])
    expect(link).not.toHaveBeenCalled()
  })
})

describe('分析组件的读屏名与工具条字随界面语言变', () => {
  it('英文界面下联动读屏名、分布柱汇总、热图工具条写英文', async () => {
    try {
      await activateLocale('en')
      expect(channelLabel(i18n, 'symbol', 'XAU')).toBe('Switch linked group to XAU')
      expect(defaultSummary(i18n).map((item) => item.label)).toEqual(['Down', 'Flat', 'Up'])
      expect(treemapLabels(i18n).size).toBe('Size by')
    } finally {
      await activateLocale('zh-CN')
    }
    expect(channelLabel(i18n, 'symbol', 'XAU')).toBe('在联动组里换到 XAU')
    expect(treemapLabels(i18n).size).toBe('大小来自')
  })
})
