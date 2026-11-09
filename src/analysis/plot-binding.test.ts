// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactComponentImplementation } from '@a2ui/react/v0_9'
import { MessageProcessor } from '@a2ui/web_core/processing'
import { ComponentContext, GenericBinder } from '@a2ui/web_core/resolution'
import { describe, expect, it } from 'vite-plus/test'
import { CATALOG_ID, createKatanaCatalog } from './katana-catalog'
import { rowsOf } from './tables'

// 组件拿到的属性（A2UI 的绑定器解析出来的）：Plot 的 data 里的函数调用要真的被求值，输入控件拿得到值也拿得到 setter。
// 这一层挡过一个实际的问题：data 声明成 record 时，绑定器不展开里面的函数调用，Plot 拿到的是调用本身。

const env = { source: () => null, link: () => {}, dataset: () => null }
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

function bind(components: Record<string, unknown>[], id: string, dataModel: Record<string, unknown> = {}) {
  const catalog = createKatanaCatalog(env)
  const processor = new MessageProcessor<ReactComponentImplementation>([catalog], undefined, { version: '1.0' })
  processor.processMessages([
    { version: '1.0', createSurface: { surfaceId: 's', catalogId: CATALOG_ID, components, dataModel } },
  ])
  const surface = processor.model.surfacesMap.get('s')!
  const component = components.find((item) => item.id === id)!.component as string
  const binder = new GenericBinder<Record<string, unknown>>(
    new ComponentContext(surface, id),
    catalog.components.get(component)!.schema,
  )
  return { binder, surface }
}

describe('组件属性的绑定', () => {
  it('Plot：data 里的函数调用被求值成表，params 读到 /params 的值', async () => {
    const { binder } = bind(
      [
        {
          id: 'root',
          component: 'Plot',
          spec: { data: { name: 'rows' }, mark: 'point' },
          data: {
            rows: { '@call': 'transform', args: { input: [1, 2], steps: [{ calculate: 'datum.value * 2', as: 'y' }] } },
          },
          params: { '@path': '/params' },
        },
      ],
      'root',
      { params: { k: 3 } },
    )
    binder.subscribe(() => {})
    let rows: unknown
    for (let waited = 0; !rows && waited < 8000; waited += 20) {
      await settle()
      rows = rowsOf((binder.snapshot.data as Record<string, unknown> | undefined)?.rows)
    }
    expect(rows).toEqual([
      { i: 0, value: 1, y: 2 },
      { i: 1, value: 2, y: 4 },
    ])
    expect(binder.snapshot.params).toEqual({ k: 3 })
    expect(binder.snapshot.spec).toEqual({ data: { name: 'rows' }, mark: 'point' })
  })

  it('NumberInput：读到绑定的值，setValue 写回 /params，别处读同一路径的跟着变', () => {
    const components = [{ id: 'root', component: 'NumberInput', label: 'k', value: { '@path': '/params/k' } }]
    const { binder, surface } = bind(components, 'root', { params: { k: 3 } })
    binder.subscribe(() => {})
    expect(binder.snapshot.value).toBe(3)
    ;(binder.snapshot.setValue as (value: number) => void)(8)
    expect(surface.dataModel.get('/params/k')).toBe(8)
    expect(binder.snapshot.value).toBe(8)
  })

  it('Select：同样读写 /params', () => {
    const components = [
      {
        id: 'root',
        component: 'Select',
        label: 'p',
        value: { '@path': '/params/p' },
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
      },
    ]
    const { binder, surface } = bind(components, 'root', { params: { p: 'a' } })
    binder.subscribe(() => {})
    expect(binder.snapshot.value).toBe('a')
    ;(binder.snapshot.setValue as (value: string) => void)('b')
    expect(surface.dataModel.get('/params/p')).toBe('b')
  })
})
