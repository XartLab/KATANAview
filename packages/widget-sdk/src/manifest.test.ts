// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import { widgetPackageSchema, widgetsCategory, type WidgetDefinition } from './manifest'

const pack = {
  name: 'demo',
  version: '1.2.3',
  katana: {
    id: 'demo-widgets',
    permissions: { network: ['api.example.com'] },
    contributes: { widgets: [{ id: 'mover-table', name: 'Movers', entry: 'dist/mover-table.js' }] },
  },
}

describe('widgets 清单', () => {
  it('认得合规的包，别的字段与类别不拒', () => {
    const parsed = widgetPackageSchema.parse({
      ...pack,
      katana: { ...pack.katana, contributes: { ...pack.katana.contributes, datasets: [] } },
    })
    expect(widgetsCategory.schema.parse(parsed.katana.contributes?.widgets)).toHaveLength(1)
  })

  it.each([
    ['入口跳出扩展目录', { entry: '../x.js' }],
    ['入口是绝对路径', { entry: '/etc/x.js' }],
    ['入口不是 js', { entry: 'x.html' }],
    ['部件 id 含大写', { id: 'Bad' }],
    ['多余字段', { extra: 1 }],
  ])('拒：%s', (_name, patch) => {
    const widgets = [{ id: 'a', name: 'A', entry: 'a.js', ...patch }]
    expect(widgetsCategory.schema.safeParse(widgets).success).toBe(false)
  })

  it('拒重复的部件 id 与不合规的联网域名', () => {
    const one = { id: 'a', name: 'A', entry: 'a.js' }
    expect(widgetsCategory.schema.safeParse([one, one]).success).toBe(false)
    expect(
      widgetPackageSchema.safeParse({ ...pack, katana: { ...pack.katana, permissions: { network: ['*'] } } }).success,
    ).toBe(false)
  })

  it('load 登记，撤销函数把登记撤干净', () => {
    const added: WidgetDefinition[] = []
    const removed: string[] = []
    const undo = widgetsCategory.load(
      [
        { id: 'a', name: 'A', entry: 'a.js' },
        { id: 'b', name: 'B', entry: 'b.js' },
      ],
      {
        extension: { id: 'demo-widgets', version: '1', network: ['api.example.com'] },
        registry: {
          add(definition) {
            added.push(definition)
            return () => removed.push(definition.id)
          },
        },
      },
    )
    expect(added.map((item) => item.network)).toEqual([['api.example.com'], ['api.example.com']])
    undo()
    expect(removed).toEqual(['b', 'a'])
  })
})
