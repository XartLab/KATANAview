// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createPluginHost } from './host'
import { definePoint, type Plugin } from './types'

const FRUIT = definePoint<string>('fruit')
const TOOL = definePoint<number>('tool')

const pack = (id: string, activate: Plugin['activate'], after?: readonly string[]): Plugin => ({
  id,
  version: '1.0.0',
  builtin: true,
  after,
  activate,
})

describe('登记与撤销', () => {
  it('登记的项能按扩展点与 id 取回，items 按登记次序', () => {
    const host = createPluginHost()
    host.activate(
      pack('a', (ctx) => {
        ctx.register(FRUIT, 'apple', '苹果')
        ctx.register(FRUIT, 'pear', '梨')
        ctx.register(TOOL, 'apple', 1)
      }),
    )
    expect(host.get(FRUIT, 'apple')?.value).toBe('苹果')
    expect(host.get(TOOL, 'apple')?.value).toBe(1)
    expect(host.get(FRUIT, 'none')).toBeUndefined()
    expect(host.items(FRUIT).map((r) => r.id)).toEqual(['apple', 'pear'])
    expect(host.packs()).toEqual([{ id: 'a', version: '1.0.0', builtin: true }])
  })

  it('撤销只摘自己登记的那一行，调几次都只生效一次', () => {
    const host = createPluginHost()
    let undo = () => {}
    host.activate(
      pack('a', (ctx) => {
        undo = ctx.register(FRUIT, 'apple', '苹果')
        ctx.register(FRUIT, 'pear', '梨')
      }),
    )
    const revision = host.revision
    undo()
    expect(host.get(FRUIT, 'apple')).toBeUndefined()
    expect(host.get(FRUIT, 'pear')).toBeDefined()
    expect(host.revision).toBe(revision + 1)
    undo()
    undo()
    expect(host.revision).toBe(revision + 1)
    // 撤销之后别的包能登记同一个 id，旧的撤销不能把新的摘掉
    host.activate(pack('b', (ctx) => void ctx.register(FRUIT, 'apple', '新苹果')))
    undo()
    expect(host.get(FRUIT, 'apple')?.value).toBe('新苹果')
  })

  it('同一扩展点里 id 重复报错，信息里有两个包名；不同扩展点可以同 id', () => {
    const host = createPluginHost()
    host.activate(pack('a', (ctx) => void ctx.register(FRUIT, 'x', '1')))
    expect(() => host.activate(pack('b', (ctx) => void ctx.register(FRUIT, 'x', '2')))).toThrow(/a.*b/)
    expect(host.get(FRUIT, 'x')?.value).toBe('1')
    expect(() => host.activate(pack('c', (ctx) => void ctx.register(TOOL, 'x', 3)))).not.toThrow()
  })

  it('重复激活同一个包报错', () => {
    const host = createPluginHost()
    host.activate(pack('a', () => {}))
    expect(() => host.activate(pack('a', () => {}))).toThrow(/已激活/)
  })

  it('停用后包登记的项与 onDispose 都没了，别的包不受影响', () => {
    const host = createPluginHost()
    const disposed: string[] = []
    host.activate(
      pack('a', (ctx) => {
        ctx.register(FRUIT, 'apple', '苹果')
        ctx.onDispose(() => disposed.push('1'))
        ctx.onDispose(() => disposed.push('2'))
      }),
    )
    host.activate(pack('b', (ctx) => void ctx.register(FRUIT, 'pear', '梨')))
    host.deactivate('a')
    expect(host.items(FRUIT).map((r) => r.id)).toEqual(['pear'])
    expect(disposed).toEqual(['2', '1']) // 反序
    expect(host.packs().map((p) => p.id)).toEqual(['b'])
    host.deactivate('a') // 没激活的包：空操作
    expect(disposed).toHaveLength(2)
  })

  it('停用以后同一个包能再激活', () => {
    const host = createPluginHost()
    const a = pack('a', (ctx) => void ctx.register(FRUIT, 'apple', '苹果'))
    host.activate(a)
    host.deactivate('a')
    expect(host.get(FRUIT, 'apple')).toBeUndefined()
    host.activate(a)
    expect(host.get(FRUIT, 'apple')?.value).toBe('苹果')
  })

  it('停用后拿着旧 ctx 再登记会报错', () => {
    const host = createPluginHost()
    let saved: Parameters<Plugin['activate']>[0] | undefined
    host.activate(pack('a', (ctx) => void (saved = ctx)))
    host.deactivate('a')
    expect(() => saved?.register(FRUIT, 'late', 'x')).toThrow(/已停用/)
    expect(host.items(FRUIT)).toHaveLength(0)
  })
})

describe('激活失败', () => {
  it('激活中途抛错：已登记的全撤掉、onDispose 跑过、错原样抛出、包不算激活', () => {
    const host = createPluginHost()
    const dispose = vi.fn()
    const boom = new Error('boom')
    expect(() =>
      host.activate(
        pack('a', (ctx) => {
          ctx.register(FRUIT, 'apple', '苹果')
          ctx.onDispose(dispose)
          ctx.register(FRUIT, 'pear', '梨')
          throw boom
        }),
      ),
    ).toThrow(boom)
    expect(host.items(FRUIT)).toHaveLength(0)
    expect(dispose).toHaveBeenCalledOnce()
    expect(host.packs()).toHaveLength(0)
    // 失败的包能改好重来
    host.activate(pack('a', (ctx) => void ctx.register(FRUIT, 'apple', '苹果')))
    expect(host.items(FRUIT)).toHaveLength(1)
  })

  it('因重复 id 失败的包，不会留下它在失败前登记的项，也不会动到原来的项', () => {
    const host = createPluginHost()
    host.activate(pack('a', (ctx) => void ctx.register(FRUIT, 'x', '1')))
    expect(() =>
      host.activate(
        pack('b', (ctx) => {
          ctx.register(FRUIT, 'y', '2')
          ctx.register(FRUIT, 'x', '3')
        }),
      ),
    ).toThrow()
    expect(host.items(FRUIT).map((r) => [r.id, r.pack])).toEqual([['x', 'a']])
  })

  it('activateAll 里某个包失败：这一批已激活的整体撤回', () => {
    const host = createPluginHost()
    expect(() =>
      host.activateAll([
        pack('a', (ctx) => void ctx.register(FRUIT, 'apple', '苹果')),
        pack('b', () => {
          throw new Error('b 坏了')
        }),
      ]),
    ).toThrow('b 坏了')
    expect(host.items(FRUIT)).toHaveLength(0)
    expect(host.packs()).toHaveLength(0)
  })
})

describe('after 次序', () => {
  const order: string[] = []
  const tracked = (id: string, after?: readonly string[]) => pack(id, () => void order.push(id), after)

  it('activateAll 让 after 里的包先激活，没有约束的包保持传入次序', () => {
    order.length = 0
    const host = createPluginHost()
    host.activateAll([tracked('c', ['b']), tracked('a'), tracked('b', ['a']), tracked('d')])
    expect(order).toEqual(['a', 'b', 'c', 'd'])
    expect(host.packs().map((p) => p.id)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('after 指到这一批里没有的包就忽略', () => {
    order.length = 0
    createPluginHost().activateAll([tracked('a', ['ghost'])])
    expect(order).toEqual(['a'])
  })

  it('after 成环报错，一个包也没激活', () => {
    const host = createPluginHost()
    expect(() => host.activateAll([tracked('a', ['b']), tracked('b', ['a'])])).toThrow(/成环/)
    expect(host.packs()).toHaveLength(0)
  })
})

describe('subscribe 与 revision', () => {
  it('一次激活只通知一次，停用也是；退订后不再通知', () => {
    const host = createPluginHost()
    const listener = vi.fn()
    const off = host.subscribe(listener)
    host.activate(
      pack('a', (ctx) => {
        ctx.register(FRUIT, 'apple', '苹果')
        ctx.register(FRUIT, 'pear', '梨')
      }),
    )
    expect(listener).toHaveBeenCalledTimes(1)
    host.deactivate('a')
    expect(listener).toHaveBeenCalledTimes(2)
    host.deactivate('a') // 空操作不通知
    expect(listener).toHaveBeenCalledTimes(2)
    off()
    host.activate(pack('b', (ctx) => void ctx.register(FRUIT, 'x', '1')))
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('单项撤销通知一次；登记表没变时 items 返回同一个数组，变了就换', () => {
    const host = createPluginHost()
    let undo = () => {}
    host.activate(pack('a', (ctx) => void (undo = ctx.register(FRUIT, 'apple', '苹果'))))
    const before = host.items(FRUIT)
    expect(host.items(FRUIT)).toBe(before)
    const listener = vi.fn()
    host.subscribe(listener)
    undo()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(host.items(FRUIT)).not.toBe(before)
  })

  it('失败的激活不留下通知：回滚完登记表跟激活前一样，revision 只增不减', () => {
    const host = createPluginHost()
    const r0 = host.revision
    expect(() =>
      host.activate(
        pack('a', (ctx) => {
          ctx.register(FRUIT, 'x', '1')
          throw new Error('x')
        }),
      ),
    ).toThrow()
    expect(host.revision).toBeGreaterThan(r0)
    expect(host.items(FRUIT)).toHaveLength(0)
  })
})

describe('dump', () => {
  it('每一行写出扩展点、id、来自哪个包与层', () => {
    const host = createPluginHost()
    host.activate(pack('a', (ctx) => void ctx.register(FRUIT, 'apple', '苹果')))
    host.activate(pack('b', (ctx) => void ctx.register(TOOL, 'saw', 7)))
    expect(host.dump()).toEqual([
      { point: 'fruit', id: 'apple', pack: 'a', value: '苹果', layers: ['pack:a'], disabled: false },
      { point: 'tool', id: 'saw', pack: 'b', value: 7, layers: ['pack:b'], disabled: false },
    ])
    host.deactivate('a')
    expect(host.dump().map((r) => r.pack)).toEqual(['b'])
  })
})
