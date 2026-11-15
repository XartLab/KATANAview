// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vite-plus/test'
import { networkSchema, widgetListingSchema, widgetsSchema } from './manifest'

describe('widgets 清单', () => {
  it('认得合规的段', () => {
    expect(widgetsSchema.parse([{ id: 'mover-table', name: 'Movers', entry: 'dist/mover-table.js' }])).toHaveLength(1)
  })

  it.each([
    ['入口跳出扩展目录', { entry: '../x.js' }],
    ['入口是绝对路径', { entry: '/etc/x.js' }],
    ['入口不是 js', { entry: 'x.html' }],
    ['部件 id 含大写', { id: 'Bad' }],
    ['多余字段', { extra: 1 }],
  ])('拒：%s', (_name, patch) => {
    expect(widgetsSchema.safeParse([{ id: 'a', name: 'A', entry: 'a.js', ...patch }]).success).toBe(false)
  })

  it('拒空段、重复的部件 id', () => {
    const one = { id: 'a', name: 'A', entry: 'a.js' }
    expect(widgetsSchema.safeParse([]).success).toBe(false)
    expect(widgetsSchema.safeParse([one, one]).success).toBe(false)
  })

  it('拒不合规的联网域名', () => {
    expect(networkSchema.safeParse(['api.example.com']).success).toBe(true)
    for (const host of ['*', '*.example.com', 'http://a.com', 'a.com:8080', 'A.com', 'a.com/x'])
      expect(networkSchema.safeParse([host]).success, host).toBe(false)
  })

  it('登记表的一行：哈希要 64 位十六进制', () => {
    const row = {
      pack: 'demo',
      id: 'a',
      name: 'A',
      entry: 'a.js',
      hash: 'a'.repeat(64),
      network: [],
      version: '1.0.0',
    }
    expect(widgetListingSchema.safeParse(row).success).toBe(true)
    expect(widgetListingSchema.safeParse({ ...row, hash: 'xyz' }).success).toBe(false)
  })
})
