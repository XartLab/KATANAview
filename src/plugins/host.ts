// SPDX-License-Identifier: AGPL-3.0-only
import type { DumpRow, ExtensionPoint, PackInfo, Plugin, PluginContext, PluginHost, Registered, Undo } from './types'

type Row = Registered<unknown>

/**
 * 前端的插件宿主：一张按（扩展点、项 id）建键的登记表，加按包记账的撤销。
 * 自己写、不用 Cordis（决策记录 0056 要定的第 1 条）：面板的规范在渲染里同步读，激活必须同步；
 * 形状照 Cordis 的 `register` 返回撤销，以后要换也只换这一个文件。
 */
export function createPluginHost(): PluginHost {
  const rows = new Map<string, Row>() // 键 `${point}\0${id}`，Map 保登记次序
  const active = new Map<string, { info: PackInfo; undos: Undo[] }>()
  const itemsCache = new Map<string, readonly Row[]>()
  const listeners = new Set<() => void>()
  let revision = 0
  let batch = 0
  let dirty = false

  const key = (point: string, id: string) => `${point}\0${id}`

  /** 直接遍历 Set：监听者在回调里退订安全。 */
  function notify(): void {
    for (const listener of listeners) listener()
  }

  function changed(): void {
    revision++
    itemsCache.clear()
    if (batch > 0) {
      dirty = true
      return
    }
    notify()
  }

  /** 一次激活 / 停用里的多处变化只通知一次。 */
  function batched(fn: () => void): void {
    batch++
    try {
      fn()
    } finally {
      batch--
      if (batch === 0 && dirty) {
        dirty = false
        notify()
      }
    }
  }

  function revert(undos: Undo[]): void {
    batched(() => {
      // 反序；一个撤销抛错不拦着别的撤销，抛完再报第一个错
      const errors: unknown[] = []
      for (const undo of [...undos].reverse()) {
        try {
          undo()
        } catch (error) {
          errors.push(error)
        }
      }
      undos.length = 0
      if (errors.length > 0) throw errors[0]
    })
  }

  function contextFor(info: PackInfo, undos: Undo[], isLive: () => boolean): PluginContext {
    return {
      pack: info,
      register<T>(point: ExtensionPoint<T>, id: string, value: T): Undo {
        if (!isLive()) throw new Error(`包 ${info.id} 已停用，不能再登记 ${point.name}/${id}`)
        const k = key(point.name, id)
        const existing = rows.get(k)
        if (existing)
          throw new Error(`扩展点 ${point.name} 里的 ${id} 已由包 ${existing.pack} 登记，包 ${info.id} 不能重复登记`)
        const row: Row = { point: point.name, id, pack: info.id, value, layers: [`pack:${info.id}`] }
        rows.set(k, row)
        changed()
        let done = false
        const undo: Undo = () => {
          if (done) return
          done = true
          if (rows.get(k) === row) {
            rows.delete(k)
            changed()
          }
        }
        undos.push(undo)
        return undo
      },
      onDispose(undo: Undo): void {
        if (!isLive()) throw new Error(`包 ${info.id} 已停用，不能再登记收拾动作`)
        undos.push(undo)
      },
    }
  }

  function activate(plugin: Plugin): void {
    if (active.has(plugin.id)) throw new Error(`包 ${plugin.id} 已激活`)
    const info: PackInfo = { id: plugin.id, version: plugin.version, builtin: plugin.builtin }
    const entry = { info, undos: [] as Undo[] }
    let live = true
    batched(() => {
      active.set(plugin.id, entry)
      try {
        plugin.activate(contextFor(info, entry.undos, () => live))
      } catch (error) {
        live = false
        active.delete(plugin.id)
        try {
          revert(entry.undos)
        } catch {
          // 以激活的错为准
        }
        throw error
      }
    })
    // 停用后 ctx 不再收新的登记
    entry.undos.push(() => {
      live = false
    })
  }

  function deactivate(id: string): void {
    const entry = active.get(id)
    if (!entry) return
    active.delete(id)
    revert(entry.undos)
  }

  function order(plugins: readonly Plugin[]): Plugin[] {
    const byId = new Map(plugins.map((p) => [p.id, p]))
    const sorted: Plugin[] = []
    const state = new Map<string, 'visiting' | 'done'>()
    const visit = (p: Plugin, trail: string[]): void => {
      const s = state.get(p.id)
      if (s === 'done') return
      if (s === 'visiting') throw new Error(`包的 after 成环：${[...trail, p.id].join(' → ')}`)
      state.set(p.id, 'visiting')
      for (const dep of p.after ?? []) {
        const target = byId.get(dep)
        if (target) visit(target, [...trail, p.id])
      }
      state.set(p.id, 'done')
      sorted.push(p)
    }
    for (const p of plugins) visit(p, [])
    return sorted
  }

  function activateAll(plugins: readonly Plugin[]): void {
    const sorted = order(plugins)
    const done: string[] = []
    batched(() => {
      try {
        for (const p of sorted) {
          activate(p)
          done.push(p.id)
        }
      } catch (error) {
        for (const id of done.reverse()) deactivate(id)
        throw error
      }
    })
  }

  return {
    activate,
    activateAll,
    deactivate,
    packs: () => [...active.values()].map((e) => e.info),
    get<T>(point: ExtensionPoint<T>, id: string) {
      return rows.get(key(point.name, id)) as Registered<T> | undefined
    },
    items<T>(point: ExtensionPoint<T>) {
      let cached = itemsCache.get(point.name)
      if (!cached) {
        cached = [...rows.values()].filter((r) => r.point === point.name)
        itemsCache.set(point.name, cached)
      }
      return cached as readonly Registered<T>[]
    },
    subscribe(listener: () => void): Undo {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get revision() {
      return revision
    },
    dump(): readonly DumpRow[] {
      return [...rows.values()].map((r) => ({ ...r, disabled: false }))
    },
  }
}
