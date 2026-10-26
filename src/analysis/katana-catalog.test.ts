// SPDX-License-Identifier: AGPL-3.0-only
import { MessageProcessor } from '@a2ui/web_core/processing'
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { describe, expect, it, vi } from 'vite-plus/test'
import { checkDefinition, COMPONENT_NAMES } from './definition'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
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
      'query',
      'field',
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
        value: { call: 'quote', args: { symbol: 'A@sim', field: 'nope' } },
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
        action: { functionCall: { call: 'link', args: { symbol: 'A@sim' } } },
      },
    ]
    processor.processMessages([
      { version: 'v1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components } },
    ])
    expect(link).not.toHaveBeenCalled()
  })
})
