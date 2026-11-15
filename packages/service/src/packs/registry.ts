// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包注册表与装载（决策记录 0052，#2057）。
// 生命周期交给 Cordis（cordis 4.0.0-rc.12，MIT，DeepSeek Harness 同版本，npm 钉死）：一个包一根 fiber，装载是 fiber 的 effect，
// effect 返回的撤销函数在 fiber.dispose() 时跑。思路照 DSH 的「每项登记都能撤销」（docs/cordis-primer.md，2026-11-15 读）。
// 只用了 Cordis 的撤销与重新挂载；它的 inject / 按依赖排序在这里没用上（类别次序是下面的 order()）。
// 类别各自登记 schema 与装载；装载层不认任何一类的内容。
// 登记表（table）的键是（类别、包、项 id）。装载是两步：各类别先装出各自的项（只暂存，不碰登记表），全部成功后同步一次性提交，
// 所以热重载时新旧两份是一次换掉的：监听方只看到一次变化，读的人不会撞见「全空」的中间态。
import { watch, type FSWatcher } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context, type Fiber } from 'cordis'
import { LIMITS } from './limits.ts'
import { describeIssue, manifestSchema, networkAllowed, type PackManifest } from './manifest.ts'
import { packFiles } from './files.ts'
import { z } from 'zod'
import {
  PackError,
  type DumpRow,
  type LoadContext,
  type LoadResult,
  type PackCategory,
  type PackIdentity,
  type PackItem,
  type PackLog,
  type PackPatch,
  type PackPermissions,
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
  /** 监听去抖（毫秒）。 */
  debounceMs?: number
  /** 装载层的日志；不给时 error、warn 写 console，info 丢掉。 */
  log?: PackLog
}

type Stored = { category: string; id: string; pack: string; data: unknown }
/** 一个包的一个类别：待登记的项（staged）、已提交的记录（committed）。 */
type Slot = {
  category: string
  state: 'loading' | 'staged' | 'committed' | 'closed'
  pending: PackItem[]
  /** load 返回前 update 缓存的项。 */
  early?: PackItem[]
  records: Map<string, Stored>
}
type ActiveEntry = {
  state: 'active'
  dir: string
  identity: PackIdentity
  manifest: PackManifest
  fiber: Fiber
  slots: Map<string, Slot>
  confirmed: PackPermissions | undefined
  /** 撤销时各个 dispose 抛的错（Cordis 会吞掉 effect 的清理异常，所以自己收）。 */
  disposeErrors: unknown[]
  watcher?: FSWatcher
}
type FailedEntry = {
  state: 'failed'
  dir: string
  id: string
  version: string | null
  error: string
  needsConfirmation?: PackPermissions
  confirmed: PackPermissions | undefined
  watcher?: FSWatcher
}
type Entry = ActiveEntry | FailedEntry

/** 清单申请的权限比人确认过的多。 */
class PermissionChangedError extends PackError {
  readonly packId: string
  readonly version: string
  readonly requested: PackPermissions
  constructor(id: string, version: string, requested: PackPermissions, extra: { network: string[]; runner: string[] }) {
    const parts = [
      extra.network.length ? `network 多了 ${extra.network.join('、')}` : '',
      extra.runner.length ? `runner 多了 ${extra.runner.join('、')}` : '',
    ].filter(Boolean)
    super(`扩展包 ${id} 的权限变了，待确认：${parts.join('；')}（用 katana packs confirm 重新确认后才装载）`)
    this.packId = id
    this.version = version
    this.requested = requested
  }
}

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function merge(base: unknown, set: unknown): unknown {
  if (!isPlain(base) || !isPlain(set)) return set
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(set)) out[key] = key in base ? merge(base[key], value) : value
  return out
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sameData = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const keyOf = (pack: string, id: string) => `${pack}\u0000${id}`

const defaultLog: PackLog = {
  info: () => undefined,
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
}

function extraPermissions(requested: PackPermissions, confirmed: PackPermissions) {
  return {
    network: requested.network.filter((item) => !confirmed.network.includes(item)),
    runner: requested.runner.filter((item) => !confirmed.runner.includes(item)),
  }
}

export function createPackRegistry(options: RegistryOptions = {}): PackRegistry {
  const root = new Context()
  const log = options.log ?? defaultLog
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
    const row = patch[`${stored.category}/${stored.pack}/${stored.id}`]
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

  function bucketOf(category: string): Map<string, Stored> {
    let bucket = table.get(category)
    if (!bucket) {
      bucket = new Map()
      table.set(category, bucket)
    }
    return bucket
  }

  /** 摘掉一个槽的记录：只摘还是自己的那一份（热重载换过之后，旧槽的撤销不会误删新的）。 */
  function removeSlot(slot: Slot): void {
    const bucket = table.get(slot.category)
    for (const [key, record] of slot.records) if (bucket?.get(key) === record) bucket.delete(key)
    slot.records.clear()
    slot.pending = []
    slot.state = 'closed'
  }

  function checkItems(category: string, pack: string, items: readonly PackItem[]): PackItem[] {
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.id)) throw new PackError(`${category} 里的 ${item.id} 在包 ${pack} 里重复了`)
      seen.add(item.id)
    }
    return [...items]
  }

  /** 已提交的槽：算差集，一次换完，没变化不通知。 */
  function swapSlot(slot: Slot, pack: string, items: readonly PackItem[]): void {
    const bucket = bucketOf(slot.category)
    const next = new Map(items.map((item) => [keyOf(pack, item.id), item]))
    let different = false
    for (const [key, record] of slot.records)
      if (!next.has(key)) {
        if (bucket.get(key) === record) bucket.delete(key)
        slot.records.delete(key)
        different = true
      }
    for (const [key, item] of next) {
      const old = slot.records.get(key)
      if (old && sameData(old.data, item.data)) continue
      const record: Stored = { category: slot.category, id: item.id, pack, data: item.data }
      slot.records.set(key, record)
      bucket.set(key, record)
      different = true
    }
    if (different) changed()
  }

  function commit(entry: ActiveEntry, replacing: Entry | undefined): void {
    if (replacing) {
      if (replacing.state === 'active') for (const slot of replacing.slots.values()) removeSlot(slot)
      replacing.watcher?.close()
    }
    for (const slot of entry.slots.values()) {
      const bucket = bucketOf(slot.category)
      for (const item of slot.pending) {
        const record: Stored = { category: slot.category, id: item.id, pack: entry.identity.id, data: item.data }
        slot.records.set(keyOf(entry.identity.id, item.id), record)
        bucket.set(keyOf(entry.identity.id, item.id), record)
      }
      slot.pending = []
      slot.state = 'committed'
    }
    packs.set(entry.identity.id, entry)
    startWatch(entry)
    changed()
  }

  function startWatch(entry: Entry): void {
    if (!options.watch) return
    const id = entry.state === 'active' ? entry.identity.id : entry.id
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      entry.watcher = watch(entry.dir, { recursive: true }, (_event, name) => {
        if (name && name.split(/[\\/]/).includes('node_modules')) return
        clearTimeout(timer)
        timer = setTimeout(() => {
          // 去抖之后这个包可能已经卸载或换了新条目：关掉的监听不再触发重载。
          if (packs.get(id) !== entry) return
          registry.reload(id).catch((error: unknown) => log.error(`热重载 ${id} 出错：${messageOf(error)}`))
        }, options.debounceMs ?? LIMITS.watchDebounceMs)
      })
      const watcher = entry.watcher
      const close = watcher.close.bind(watcher)
      watcher.close = () => {
        clearTimeout(timer)
        close()
      }
    } catch {
      // 平台不支持递归监听就不热重载，手动 reload 仍可用。
    }
  }

  /** 撤销链：每一项各自 try，全部跑完，错误收起来；Cordis 会吞掉 effect 清理里抛的异常，所以这里不往外抛。 */
  function makeUnwind(label: string, undos: Undo[], errors: unknown[], controller: AbortController) {
    return async () => {
      controller.abort()
      for (const undo of undos.splice(0).reverse()) {
        try {
          await undo()
        } catch (error) {
          errors.push(error)
          log.error(`${label} 撤销时出错：${messageOf(error)}`)
        }
      }
    }
  }

  const prefixed = (label: string): PackLog => ({
    info: (message) => log.info(`[${label}] ${message}`),
    warn: (message) => log.warn(`[${label}] ${message}`),
    error: (message) => log.error(`[${label}] ${message}`),
  })

  async function mount(
    dir: string,
    mountOptions: { confirmed?: PackPermissions | undefined; replacing?: Entry | undefined },
  ): Promise<ActiveEntry> {
    const { identity, manifest, values } = await prepare(dir)
    const existing = packs.get(identity.id)
    if (existing?.state === 'active' && existing !== mountOptions.replacing)
      throw new PackError(`扩展包 ${identity.id} 已经装了（版本 ${existing.identity.version}）`)
    const replacing = mountOptions.replacing ?? (existing?.state === 'failed' ? existing : undefined)
    const { confirmed } = mountOptions
    if (confirmed) {
      const extra = extraPermissions(identity.permissions, confirmed)
      if (extra.network.length || extra.runner.length)
        throw new PermissionChangedError(identity.id, identity.version, identity.permissions, extra)
    }
    const files = packFiles(dir)
    const controller = new AbortController()
    const slots = new Map<string, Slot>()
    const disposeErrors: unknown[] = []
    let failure: unknown
    const fiber = root.plugin({
      name: `pack:${identity.id}`,
      async apply(ctx) {
        // 必须 await effect：Cordis 不等异步 effect，不 await 的话 `await fiber` 先返回、装载还在跑（2026-11-15 尖刺实测）。
        await ctx.effect(async () => {
          const undos: Undo[] = []
          const unwind = makeUnwind(`扩展包 ${identity.id}`, undos, disposeErrors, controller)
          try {
            for (const name of order(Array.from(values.keys()))) {
              const category = categories.get(name) as PackCategory<unknown>
              const slot: Slot = { category: name, state: 'loading', pending: [], records: new Map() }
              slots.set(name, slot)
              const context: LoadContext = {
                pack: identity,
                files,
                log: prefixed(`${identity.id}/${name}`),
                signal: controller.signal,
                update(items) {
                  if (slot.state === 'closed') return
                  const checked = checkItems(name, identity.id, items)
                  // load 返回前的 update 先缓存，load 返回后以它为准、随提交一起进表（同一次通知）。
                  if (slot.state === 'loading') {
                    slot.early = checked
                    return
                  }
                  if (slot.state === 'staged') slot.pending = checked
                  else swapSlot(slot, identity.id, checked)
                },
              }
              let result: LoadResult
              try {
                result = await category.load(values.get(name), context)
                slot.pending = slot.early ?? checkItems(name, identity.id, result.items)
                slot.state = 'staged'
              } catch (error) {
                slot.state = 'closed'
                throw new PackError(`扩展包 ${identity.id} 的 ${name} 装不上：${messageOf(error)}`)
              }
              undos.push(async () => {
                removeSlot(slot)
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
      await fiber.dispose().catch(() => undefined)
      const original = failure ?? error
      if (disposeErrors.length === 0) throw original
      throw new PackError(
        `${messageOf(original)}\n  回滚时还有 ${disposeErrors.length} 处撤销失败：`,
        disposeErrors.map(messageOf),
      )
    }
    const entry: ActiveEntry = { state: 'active', dir, identity, manifest, fiber, slots, confirmed, disposeErrors }
    commit(entry, replacing)
    return entry
  }

  /** 拆掉一个条目（不动 packs 表）：撤销链跑完，表里该包的记录摘干净，撤销里的错误汇总抛出。 */
  async function teardown(entry: Entry): Promise<void> {
    entry.watcher?.close()
    if (entry.state !== 'active') return
    try {
      await entry.fiber.dispose()
    } finally {
      for (const slot of entry.slots.values()) removeSlot(slot)
    }
    if (entry.disposeErrors.length > 0)
      throw new PackError(
        `卸载扩展包 ${entry.identity.id} 时有 ${entry.disposeErrors.length} 处撤销失败（登记表已清理）：`,
        entry.disposeErrors.map(messageOf),
      )
  }

  async function unmount(id: string): Promise<void> {
    const entry = packs.get(id)
    if (!entry) throw new PackError(`没有装扩展包 ${id}`)
    packs.delete(id)
    try {
      await teardown(entry)
    } finally {
      changed()
    }
  }

  const failedFrom = (
    id: string,
    dir: string,
    version: string | null,
    error: unknown,
    confirmed: PackPermissions | undefined,
  ): FailedEntry => ({
    state: 'failed',
    dir,
    id,
    version,
    error: messageOf(error),
    ...(error instanceof PermissionChangedError ? { needsConfirmation: error.requested } : {}),
    confirmed,
  })

  const statusOf = (entry: Entry): PackStatus =>
    entry.state === 'active'
      ? {
          id: entry.identity.id,
          version: entry.identity.version,
          dir: entry.dir,
          state: 'active',
          permissions: entry.identity.permissions,
          contributes: Object.fromEntries(
            Array.from(entry.slots, ([name, slot]) => [name, slot.records.size] as const).filter(
              ([, count]) => count > 0,
            ),
          ),
        }
      : {
          id: entry.id,
          version: entry.version,
          dir: entry.dir,
          state: 'failed',
          error: entry.error,
          ...(entry.needsConfirmation ? { needsConfirmation: entry.needsConfirmation } : {}),
        }

  const registry: PackRegistry = {
    registerCategory(category) {
      if (categories.has(category.name)) throw new PackError(`类别 ${category.name} 已经登记过`)
      categories.set(category.name, category)
      return () => {
        if (categories.get(category.name) === category) categories.delete(category.name)
      }
    },
    categories: () => Array.from(categories.keys()),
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
          Array.from(values, ([name, value]) => [name, Array.isArray(value) ? value.length : 1] as const),
        ),
      }
    },
    load: (dirArg, loadOptions) =>
      serial(async () => {
        const dir = await realpath(resolve(dirArg)).catch(() => {
          throw new PackError(`目录不存在：${dirArg}`)
        })
        try {
          return statusOf(
            await mount(dir, { confirmed: loadOptions?.confirmed, replacing: undefined }),
          ) as PackStatus & {
            state: 'active'
          }
        } catch (error) {
          if (error instanceof PermissionChangedError) {
            const old = packs.get(error.packId)
            if (old?.state !== 'active') {
              old?.watcher?.close()
              const failed = failedFrom(error.packId, dir, error.version, error, loadOptions?.confirmed)
              packs.set(error.packId, failed)
              startWatch(failed)
              changed()
            }
          }
          throw error
        }
      }),
    unload: (id) => serial(() => unmount(id)),
    reload: (id, reloadOptions) =>
      serial(async () => {
        const old = packs.get(id)
        if (!old) throw new PackError(`没有装扩展包 ${id}`)
        const confirmed = reloadOptions?.confirmed ?? old.confirmed
        try {
          const entry = await mount(old.dir, { confirmed, replacing: old })
          // 新的已经一次换上（commit 里通知过一次），旧的在这之后安静地拆；拆出错只记日志，不让重载失败。
          await teardown(old).catch((error: unknown) => log.error(`热重载 ${id}：旧版本撤销出错：${messageOf(error)}`))
          return statusOf(entry)
        } catch (error) {
          // 开发模式：新清单不合格就让包停在 failed，错误写明；改好存盘后监听再触发一次重载。
          const version = old.state === 'active' ? old.identity.version : old.version
          await teardown(old).catch((cause: unknown) => log.error(`热重载 ${id}：旧版本撤销出错：${messageOf(cause)}`))
          const failed = failedFrom(id, old.dir, version, error, confirmed)
          packs.set(id, failed)
          startWatch(failed)
          changed()
          return statusOf(failed)
        }
      }),
    list: () => Array.from(packs.values(), statusOf),
    items(category, pack) {
      const rows: RegisteredItem[] = []
      for (const [name, bucket] of table) {
        if (category !== undefined && name !== category) continue
        for (const stored of bucket.values()) {
          if (pack !== undefined && stored.pack !== pack) continue
          const { disabled, ...row } = effective(stored)
          if (!disabled) rows.push(row)
        }
      }
      return rows
    },
    get(category, pack, id) {
      const stored = table.get(category)?.get(keyOf(pack, id))
      if (!stored) return undefined
      const { disabled, ...row } = effective(stored)
      return disabled ? undefined : row
    },
    jsonSchema() {
      const toSchema = (schema: z.ZodType): Record<string, unknown> => {
        try {
          const out = z.toJSONSchema(schema, { target: 'draft-07', io: 'input' }) as Record<string, unknown>
          delete out.$schema
          return out
        } catch {
          return {}
        }
      }
      const base = toSchema(manifestSchema)
      const properties = base.properties as Record<string, Record<string, unknown>>
      properties.contributes = {
        type: 'object',
        properties: Object.fromEntries(
          Array.from(categories.values())
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((category) => [category.name, toSchema(category.schema)]),
        ),
        additionalProperties: false,
      }
      return {
        $schema: 'http://json-schema.org/draft-07/schema#',
        title: 'KATANA extension pack manifest (package.json "katana" field)',
        ...base,
      }
    },
    setPatch(next) {
      patch = next
      changed()
    },
    dump: () => Array.from(table.values()).flatMap((bucket) => Array.from(bucket.values(), effective)) as DumpRow[],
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
      const errors: string[] = []
      await serial(async () => {
        for (const id of Array.from(packs.keys())) {
          try {
            await unmount(id)
          } catch (error) {
            errors.push(messageOf(error))
          }
        }
      })
      await root.fiber.dispose()
      if (errors.length > 0) throw new PackError('关闭时有扩展包撤销失败', errors)
    },
  }
  return registry
}
