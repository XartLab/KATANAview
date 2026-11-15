// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包注册表与装载（决策记录 0052，#2057）。
// 生命周期交给 Cordis（cordis 4.0.0-rc.12，MIT，DeepSeek Harness 同版本，npm 钉死）：一个包一根 fiber，登记是 fiber 的 effect，
// effect 返回的撤销函数在 fiber.dispose() 时跑。思路照 DSH 的「每项登记都能撤销」（docs/cordis-primer.md，2026-11-15 读）。
// 类别各自登记 schema 与装载；装载层不认任何一类的内容。登记项放在这里的表里，卸载时由这里摘掉，类别不用自己记。
import { watch, type FSWatcher } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context, type Fiber } from 'cordis'
import { describeIssue, manifestSchema, networkAllowed, type PackManifest } from './manifest.ts'
import { packFiles } from './files.ts'
import {
  PackError,
  type DumpRow,
  type LoadResult,
  type PackCategory,
  type PackIdentity,
  type PackItem,
  type PackPatch,
  type PackRegistry,
  type PackStatus,
  type RegisteredItem,
  type Undo,
} from './types.ts'

export type RegistryOptions = {
  /** 当前 profile 的名字，写进每一行的 layers。 */
  profile?: string
  /** 开发模式：监听已装包的目录，文件变了不重启服务就重载。 */
  watch?: boolean
  /** 监听去抖（毫秒）：编辑器一次保存常触发几次事件；待测量，先取 100。 */
  debounceMs?: number
}

type Stored = { category: string; id: string; pack: string; data: unknown }
type Entry =
  | { state: 'active'; dir: string; identity: PackIdentity; manifest: PackManifest; fiber: Fiber; watcher?: FSWatcher }
  | { state: 'failed'; dir: string; id: string; version: string | null; error: string; watcher?: FSWatcher }

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function merge(base: unknown, set: unknown): unknown {
  if (!isPlain(base) || !isPlain(set)) return set
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(set)) out[key] = key in base ? merge(base[key], value) : value
  return out
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createPackRegistry(options: RegistryOptions = {}): PackRegistry {
  const root = new Context()
  const categories = new Map<string, PackCategory<any>>()
  const table = new Map<string, Map<string, Stored>>()
  const packs = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let patch: PackPatch = {}
  let revision = 0
  let chain: Promise<unknown> = Promise.resolve()

  // 装、卸载、重载一次只做一个：监听触发的重载与命令行的操作不会交错。
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task)
    chain = run.catch(() => undefined)
    return run
  }
  const changed = () => {
    revision += 1
    for (const listener of Array.from(listeners)) listener()
  }

  function effective(stored: Stored): RegisteredItem & { disabled: boolean } {
    const row = patch[`${stored.category}/${stored.id}`]
    const layers = [`pack:${stored.pack}`, ...(options.profile ? [`profile:${options.profile}`] : [])]
    if (row === undefined) return { ...stored, layers, disabled: false }
    return {
      ...stored,
      data: row.set ? merge(stored.data, row.set) : stored.data,
      layers: [...layers, 'patch'],
      disabled: row.disabled === true,
    }
  }

  function order(names: readonly string[]): string[] {
    const present = new Set(names)
    const done = new Set<string>()
    const out: string[] = []
    const visit = (name: string, trail: string[]) => {
      if (done.has(name)) return
      if (trail.includes(name)) throw new PackError(`类别的装载次序成了环：${[...trail, name].join(' → ')}`)
      for (const before of categories.get(name)?.after ?? []) if (present.has(before)) visit(before, [...trail, name])
      done.add(name)
      out.push(name)
    }
    for (const name of [...names].sort()) visit(name, [])
    return out
  }

  /** 读清单、逐项校验；不装。问题攒在一起一次报完。 */
  async function prepare(
    dir: string,
  ): Promise<{ identity: PackIdentity; manifest: PackManifest; values: Map<string, unknown> }> {
    let text: string
    try {
      text = await readFile(join(dir, 'package.json'), 'utf8')
    } catch {
      throw new PackError(`${dir} 里没有 package.json`)
    }
    let pkg: unknown
    try {
      pkg = JSON.parse(text)
    } catch (error) {
      throw new PackError(`${dir}/package.json 不是合法的 JSON：${messageOf(error)}`)
    }
    const field = isPlain(pkg) ? pkg.katana : undefined
    if (field === undefined) throw new PackError(`${dir}/package.json 里没有 katana 字段，不是扩展包`)
    const parsed = manifestSchema.safeParse(field)
    if (!parsed.success)
      throw new PackError(
        '扩展包清单不合格',
        parsed.error.issues.map((issue) => describeIssue(issue, 'katana')),
      )
    const manifest = parsed.data as PackManifest
    const problems: string[] = []
    const values = new Map<string, unknown>()
    for (const [name, raw] of Object.entries(manifest.contributes)) {
      const category = categories.get(name)
      if (!category) {
        problems.push(
          `katana.contributes.${name}：未知类别：${name}（已登记的类别：${[...categories.keys()].sort().join('、') || '无'}）`,
        )
        continue
      }
      const result = category.schema.safeParse(raw)
      if (!result.success) {
        for (const issue of result.error.issues) problems.push(describeIssue(issue, `katana.contributes.${name}`))
        continue
      }
      values.set(name, result.data)
      let needs
      try {
        needs = await category.needs?.(result.data, packFiles(dir))
      } catch (error) {
        problems.push(`katana.contributes.${name}：${messageOf(error)}`)
        continue
      }
      for (const host of needs?.network ?? [])
        if (!networkAllowed(manifest.permissions.network, host))
          problems.push(`katana.contributes.${name}：要连 ${host}，但 permissions.network 没声明它`)
      for (const command of needs?.runner ?? [])
        if (!manifest.permissions.runner.includes(command))
          problems.push(`katana.contributes.${name}：要起命令 ${command}，但 permissions.runner 没声明它`)
    }
    if (problems.length > 0) throw new PackError(`扩展包 ${manifest.id} 的清单不合格`, problems)
    return {
      identity: { id: manifest.id, version: manifest.version, dir, permissions: manifest.permissions },
      manifest,
      values,
    }
  }

  function addItems(category: string, pack: string, items: readonly PackItem[]): () => void {
    const bucket = table.get(category) ?? new Map<string, Stored>()
    table.set(category, bucket)
    const seen = new Set<string>()
    for (const item of items) {
      const owner = bucket.get(item.id)
      if (owner)
        throw new PackError(`${category} 里的 ${item.id} 已经由扩展包 ${owner.pack} 登记，包 ${pack} 不能再登记`)
      if (seen.has(item.id)) throw new PackError(`${category} 里的 ${item.id} 在包 ${pack} 里重复了`)
      seen.add(item.id)
    }
    for (const item of items) bucket.set(item.id, { category, id: item.id, pack, data: item.data })
    return () => {
      for (const item of items) bucket.delete(item.id)
    }
  }

  function startWatch(entry: Entry): void {
    if (!options.watch) return
    const id = entry.state === 'active' ? entry.identity.id : entry.id
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      entry.watcher = watch(entry.dir, { recursive: true }, (_event, name) => {
        if (name && name.split(/[\\/]/).includes('node_modules')) return
        clearTimeout(timer)
        timer = setTimeout(() => void registry.reload(id).catch(() => undefined), options.debounceMs ?? 100)
      })
    } catch {
      // 平台不支持递归监听就不热重载，手动 reload 仍可用。
    }
  }

  async function mount(dir: string): Promise<Entry> {
    const { identity, manifest, values } = await prepare(dir)
    const existing = packs.get(identity.id)
    if (existing?.state === 'active')
      throw new PackError(`扩展包 ${identity.id} 已经装了（版本 ${existing.identity.version}）`)
    let failure: unknown
    const files = packFiles(dir)
    const fiber = root.plugin({
      name: `pack:${identity.id}`,
      async apply(ctx) {
        // 必须 await effect：Cordis 不等异步 effect，不 await 的话 `await fiber` 先返回、装载还在跑（2026-11-15 尖刺实测）。
        await ctx.effect(async () => {
          const undos: Undo[] = []
          const unwind = async () => {
            for (const undo of undos.splice(0).reverse()) await undo()
          }
          try {
            for (const name of order([...values.keys()])) {
              const category = categories.get(name) as PackCategory<unknown>
              let result: LoadResult
              try {
                result = await category.load(values.get(name), { pack: identity, files })
              } catch (error) {
                throw new PackError(`扩展包 ${identity.id} 的 ${name} 装不上：${messageOf(error)}`)
              }
              const undoItems = addItems(name, identity.id, result.items)
              undos.push(async () => {
                undoItems()
                await result.dispose?.()
              })
            }
          } catch (error) {
            failure = error
            await unwind()
            throw error
          }
          return unwind
        }, `pack:${identity.id}`)
      },
    })
    try {
      await fiber
    } catch (error) {
      await fiber.dispose()
      throw failure ?? error
    }
    const entry: Entry = { state: 'active', dir, identity, manifest, fiber }
    packs.set(identity.id, entry)
    startWatch(entry)
    changed()
    return entry
  }

  async function unmount(id: string): Promise<Entry> {
    const entry = packs.get(id)
    if (!entry) throw new PackError(`没有装扩展包 ${id}`)
    entry.watcher?.close()
    if (entry.state === 'active') await entry.fiber.dispose()
    packs.delete(id)
    changed()
    return entry
  }

  const statusOf = (entry: Entry): PackStatus =>
    entry.state === 'active'
      ? {
          id: entry.identity.id,
          version: entry.identity.version,
          dir: entry.dir,
          state: 'active',
          permissions: entry.identity.permissions,
          contributes: Object.fromEntries(
            [...table.entries()]
              .map(([name, bucket]) => [name, [...bucket.values()].filter((i) => i.pack === entry.identity.id).length])
              .filter(([, n]) => (n as number) > 0),
          ),
        }
      : { id: entry.id, version: entry.version, dir: entry.dir, state: 'failed', error: entry.error }

  const registry: PackRegistry = {
    registerCategory(category) {
      if (categories.has(category.name)) throw new PackError(`类别 ${category.name} 已经登记过`)
      categories.set(category.name, category)
      return () => {
        if (categories.get(category.name) === category) categories.delete(category.name)
      }
    },
    categories: () => [...categories.keys()],
    async inspect(dirArg) {
      const dir = await realpath(resolve(dirArg)).catch(() => {
        throw new PackError(`目录不存在：${dirArg}`)
      })
      const { manifest, values } = await prepare(dir)
      return {
        id: manifest.id,
        version: manifest.version,
        markets: manifest.markets,
        permissions: manifest.permissions,
        contributes: Object.fromEntries(
          [...values.entries()].map(([name, value]) => [name, Array.isArray(value) ? value.length : 1]),
        ),
      }
    },
    load: (dirArg) =>
      serial(async () => {
        const dir = await realpath(resolve(dirArg)).catch(() => {
          throw new PackError(`目录不存在：${dirArg}`)
        })
        const entry = await mount(dir)
        return statusOf(entry) as PackStatus & { state: 'active' }
      }),
    unload: (id) =>
      serial(async () => {
        await unmount(id)
      }),
    reload: (id) =>
      serial(async () => {
        const old = packs.get(id)
        if (!old) throw new PackError(`没有装扩展包 ${id}`)
        const dir = old.dir
        await unmount(id)
        try {
          return statusOf(await mount(dir))
        } catch (error) {
          // 开发模式：新清单不合格就让包停在 failed，错误写明；改好存盘后监听再触发一次重载。
          const failed: Entry = {
            state: 'failed',
            dir,
            id,
            version: old.state === 'active' ? old.identity.version : old.version,
            error: messageOf(error),
          }
          packs.set(id, failed)
          startWatch(failed)
          changed()
          return statusOf(failed)
        }
      }),
    list: () => [...packs.values()].map(statusOf),
    items(category) {
      const rows: RegisteredItem[] = []
      for (const [name, bucket] of table) {
        if (category !== undefined && name !== category) continue
        for (const stored of bucket.values()) {
          const { disabled, ...row } = effective(stored)
          if (!disabled) rows.push(row)
        }
      }
      return rows
    },
    get: (category, id) => {
      const stored = table.get(category)?.get(id)
      if (!stored) return undefined
      const { disabled, ...row } = effective(stored)
      return disabled ? undefined : row
    },
    setPatch(next) {
      patch = next
      changed()
    },
    dump: () => [...table.values()].flatMap((bucket) => [...bucket.values()].map(effective)) as DumpRow[],
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get revision() {
      return revision
    },
    async dispose() {
      await serial(async () => {
        for (const id of Array.from(packs.keys())) await unmount(id)
      })
      await root.fiber.dispose()
    },
  }
  return registry
}
