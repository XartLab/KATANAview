// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包的管理口（决策记录 0055，#2058）：把装载层（注册表 + 安装管理器）接进服务，给前端「列扩展」「按类别取登记项」「装」「卸」，
// 登记表变了让等着的请求醒来（长轮询，见 route.ts）。内置包（随应用发的，builtin-dir.ts）与装进数据目录的包走同一个注册表、同一条装载路径。
// 装是两步：先 pnpm 装进来并读清单，把权限交给人；人确认之后才登记（manager.add 的 confirm 回调在这里挂起，等 decide）。
// 启停（#2783，TSP U02）：人在设置里停用的包不装载（启动时跳过、在用的卸下），它登记的工具、数据集、配色都不在；停用记在
// <数据目录>/packs/disabled.json（按包 id，带停用时刻），没有数据目录时只在这次运行里记着。装载失败的包自动算停用，原因写在 error 里，
// 打开开关就再装一次。照 TSP 的页面插件启停（backend/app/services/ext_pages.py 的 set_enabled 与 update_manifest：试载出错就停用并记错误，
// 提交 ef7a9c9c，2026-12-08 读，只看口径）；TSP 把停用状态写在每个插件自己的 page.json 里，我们的包目录归 pnpm 管，所以另放一份。
import { PACK_ID } from './manifest.ts'
import { readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { RunnerHost } from '../runners/host.ts'
import { createDefaultPackRegistry } from './index.ts'
import { createPackManager, type PackManager } from './manager.ts'
import {
  PackError,
  type PackInspection,
  type PackPermissions,
  type PackRegistry,
  type RegisteredItem,
} from './types.ts'

/** 前端看到的一个包。builtin 的包卸不掉；name 是 npm 包名（卸载用），内置包没有。 */
export type PackEntry = {
  id: string
  version: string | null
  /** disabled：人停用的，不装载；failed：装载失败（自动停用），error 写原因。 */
  state: 'active' | 'failed' | 'disabled'
  builtin: boolean
  name: string | null
  markets: readonly string[]
  permissions: PackPermissions
  contributes: Readonly<Record<string, number>>
  error: string | null
  /** 清单要的权限比人确认过的多：包没装载，等人在设置里重新确认（#2057 的 needsConfirmation）。 */
  needsConfirmation: PackPermissions | null
  /** 人停用它的时刻（毫秒）；没停用是 null。 */
  disabledAt: number | null
}

export type WireItem = { id: string; pack: string; data: unknown }

export type PacksView = {
  revision: number
  /** 没有数据目录（或没有 pnpm 管理器）时不能装卸，只有内置包。 */
  installable: boolean
  packs: PackEntry[]
  items: Record<string, WireItem[]>
}

/** 没装载的包（停用的、装载失败的）：列表要列它、启用时照这个目录再装。 */
type Unloaded = { id: string; dir: string; version: string | null; builtin: boolean }

/** 确认的那一步找不到对应的安装（过期、被取消、换了新的）：HTTP 回 410，不是 409。 */
export class PackGoneError extends PackError {}

export type AddStart = { id: string; inspection: PackInspection }
export type AddOutcome = { installed: boolean; name: string | null }

/** 装等人确认最多等多久：10 分钟，起步值（人看权限清单的时间，没有实测，待测量，#2065）；超时当作不同意并撤掉。 */
export const CONFIRM_TIMEOUT_MS = 10 * 60_000

/** 送给前端的项：WASM 与数据源配置原文不送（大、前端用不着），只留能列出来的。 */
function wire(item: RegisteredItem): WireItem {
  let data = item.data
  if (item.category === 'scripts' && typeof data === 'object' && data !== null) {
    const { wasm: _wasm, ...rest } = data as Record<string, unknown>
    data = rest
  } else if (item.category === 'datasets' && typeof data === 'object' && data !== null) {
    const { text: _text, config: _config, ...rest } = data as Record<string, unknown>
    data = rest
  }
  return { id: item.id, pack: item.pack, data }
}

type Pending = {
  spec: string
  decide: (approve: boolean) => void
  done: Promise<{ installed: boolean; name?: string }>
  timer: ReturnType<typeof setTimeout>
}

export type PackAdmin = {
  registry: PackRegistry
  /** 装载内置包与 profile 里已装的包；单个包装不上只记下。返回失败清单。 */
  start(): Promise<{ name: string; error: string }[]>
  view(): Promise<PacksView>
  /** 登记表的变化计数超过 after 才回；等不到就在 timeoutMs 后回现状。 */
  wait(after: number, timeoutMs: number, signal?: AbortSignal): Promise<PacksView>
  add(spec: string): Promise<AddStart>
  /** 权限变了的包重新确认：同样先给人看新权限，decide 同意才装载。 */
  reconfirm(name: string): Promise<AddStart>
  decide(id: string, approve: boolean): Promise<AddOutcome>
  remove(name: string): Promise<void>
  /** 启停（#2783）：停用就卸下并记住，下次启动也不装；启用就再装一次（装不上停在装载失败，写原因）。 */
  setEnabled(id: string, enabled: boolean): Promise<void>
  close(): Promise<void>
}

/** 停用记录的内容；形状不对就抛（读成空清单等于把停用过的全装回来）。 */
function parseDisabled(value: unknown): [string, number][] {
  const packs = (value as { packs?: unknown } | null)?.packs
  if (typeof packs !== 'object' || packs === null || Array.isArray(packs)) throw new Error('缺 packs 对象')
  return Object.entries(packs as Record<string, { at?: unknown } | null>).map(([id, item]) => {
    // 坏了一个字节也能解析出另一个名字：照收就等于把原来那个装回来。
    if (!PACK_ID.test(id)) throw new Error(`包 ID 不合法：${id}`)
    const at = item?.at
    if (typeof at !== 'number' || !Number.isFinite(at)) throw new Error(`${id} 缺停用时刻`)
    return [id, at]
  })
}

export function createPackAdmin(options: {
  /** 装包的根（<数据目录>/packs）；不给就只有内置包。 */
  root?: string
  /** 内置包目录（builtin-dir.ts）；不给就没有内置包。 */
  builtinDir?: string | null
  /** 测试里换 pnpm。 */
  manager?: (registry: PackRegistry, root: string) => PackManager
  /** 运行器宿主；服务里传 production 造的那个，它的数据源已并进数据源清单。 */
  runners?: RunnerHost
  watch?: boolean
  log?: (message: string, error?: unknown) => void
  /** 停用时刻的时钟；测试里换。 */
  now?: () => number
}): PackAdmin {
  const registry = createDefaultPackRegistry(
    { profile: 'default', ...(options.watch ? { watch: true } : {}) },
    options.runners,
  )
  const now = options.now ?? Date.now
  /** 人停用的包：id → 停用时刻（存在 disabled.json）。 */
  const wanted = new Map<string, number>()
  /** 停用着、没装载的包：列表里照样列出来（id、版本、哪个目录、来自哪里）。 */
  const off = new Map<string, Unloaded>()
  /** 装载失败的包（注册表里没有它，权限待确认的那种在注册表里另算）：原因与目录，打开开关就照这个目录再装。 */
  const broken = new Map<string, Unloaded & { error: string }>()
  const disabledPath = options.root ? join(options.root, 'disabled.json') : null
  /**
   * 兜底：记录在那儿但读不了或读不懂时，分不清哪些包是人停用的，一个都不装（列表里记成装载失败、写这句原因），
   * 开关也拒绝，免得拿空清单盖掉原记录。修好或删掉文件、重启服务后照常。没有这个文件（首次启动）不算。
   */
  let unreadable: string | null = null
  async function readDisabled(): Promise<void> {
    if (!disabledPath) return
    try {
      const text = await readFile(disabledPath, 'utf8')
      for (const [id, at] of parseDisabled(JSON.parse(text))) wanted.set(id, at)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      const reason = error instanceof Error ? error.message : String(error)
      unreadable = `停用记录 ${disabledPath} 读不懂（${reason}）；修好或删掉它再重启服务`
      options.log?.(unreadable, error)
    }
  }
  /** 改一个包的停用记录（at 为 null 是去掉）。先写盘、成了才改内存：写失败时状态原样，同一个请求可以重试。 */
  async function record(id: string, at: number | null): Promise<void> {
    if (at === null && !wanted.has(id)) return
    const next = new Map(wanted)
    if (at === null) next.delete(id)
    else next.set(id, at)
    if (disabledPath) {
      const packs = Object.fromEntries([...next].map(([key, time]) => [key, { at: time }]))
      // 先写临时文件再改名，同 manager.ts 的 writeAtomic。
      await writeFile(`${disabledPath}.tmp`, JSON.stringify({ packs }, null, 2), { mode: 0o600 })
      await rename(`${disabledPath}.tmp`, disabledPath)
    }
    if (at === null) wanted.delete(id)
    else wanted.set(id, at)
  }
  /** 启动时这个目录的包要不要跳过：人停用过的跳过，并记进 off（列表里要列出来）；停用记录读不懂时全部跳过。 */
  async function skipped(dir: string, builtin: boolean): Promise<boolean> {
    if (unreadable) {
      await remember(dir, basename(dir), builtin, unreadable)
      return true
    }
    if (wanted.size === 0) return false
    const inspection = await registry.inspect(dir).catch(() => null)
    if (!inspection || !wanted.has(inspection.id)) return false
    const real = await realpath(dir).catch(() => dir)
    off.set(inspection.id, { id: inspection.id, dir: real, version: inspection.version, builtin })
    return true
  }
  const manager = options.root
    ? (options.manager?.(registry, options.root) ??
      createPackManager({ root: options.root, registry, skip: (dir) => skipped(dir, false) }))
    : null
  const builtinDirs = new Set<string>()
  const waiters = new Set<() => void>()
  registry.onChange(() => {
    for (const wake of Array.from(waiters)) wake()
  })
  let pending: (Pending & { id: string }) | null = null
  let busy = false
  // 包名来自 profile，装卸时先改登记表、后写 profile：登记表的修订号不变时名字可能变了，所以另算一个本地的修订。
  let bump = 0
  const revisionNow = () => registry.revision + bump
  const changed = () => {
    bump += 1
    for (const wake of Array.from(waiters)) wake()
  }
  let cache: { revision: number; view: PacksView } | null = null

  /** 启动时装不上的包记成「装载失败」（自动停用）：读得出清单就用清单里的 id 与版本，读不出就用目录名。权限待确认的那种注册表里已有，不重复记。 */
  async function remember(dir: string, fallback: string, builtin: boolean, error: string): Promise<void> {
    const real = await realpath(dir).catch(() => dir)
    if (registry.list().some((status) => status.dir === real || status.dir === dir)) return
    const inspection = await registry.inspect(dir).catch(() => null)
    const id = inspection?.id ?? fallback
    broken.set(id, { id, dir: real, version: inspection?.version ?? null, builtin, error })
  }

  const exclusive = async <T>(task: () => Promise<T>): Promise<T> => {
    if (busy) throw new PackError('另一项安装或卸载正在进行，等它完成再试')
    busy = true
    try {
      return await task()
    } finally {
      busy = false
    }
  }

  async function names(): Promise<Map<string, string>> {
    // 登记表里的包目录（解开符号链接后）对应哪个 npm 包名：卸载按包名。
    const byDir = new Map<string, string>()
    if (!manager || !options.root) return byDir
    for (const { name } of await manager.list()) {
      const dir = join(options.root, 'node_modules', name)
      byDir.set(dir, name)
      const real = await realpath(dir).catch(() => null)
      if (real) byDir.set(real, name)
    }
    return byDir
  }

  async function build(): Promise<PacksView> {
    const revision = revisionNow()
    const byDir = await names()
    const packs: PackEntry[] = []
    const none = { markets: [], permissions: { network: [], runner: [] }, contributes: {}, needsConfirmation: null }
    for (const item of off.values())
      packs.push({
        id: item.id,
        version: item.version,
        builtin: item.builtin,
        name: item.builtin ? null : (byDir.get(item.dir) ?? null),
        state: 'disabled',
        ...none,
        error: null,
        disabledAt: wanted.get(item.id) ?? null,
      })
    for (const item of broken.values())
      packs.push({
        id: item.id,
        version: item.version,
        builtin: item.builtin,
        name: item.builtin ? null : (byDir.get(item.dir) ?? null),
        state: 'failed',
        ...none,
        error: item.error,
        disabledAt: null,
      })
    for (const status of registry.list()) {
      const builtin = [...builtinDirs].some((dir) => status.dir === dir || status.dir.startsWith(`${dir}/`))
      const base = { id: status.id, builtin, name: builtin ? null : (byDir.get(status.dir) ?? null) }
      if (status.state === 'failed') {
        packs.push({
          ...base,
          version: status.version,
          state: 'failed',
          markets: [],
          permissions: { network: [], runner: [] },
          contributes: {},
          error: status.error,
          needsConfirmation: status.needsConfirmation ?? null,
          disabledAt: null,
        })
        continue
      }
      const inspection = await registry.inspect(status.dir).catch(() => null)
      packs.push({
        ...base,
        version: status.version,
        state: 'active',
        markets: inspection?.markets ?? [],
        permissions: status.permissions,
        contributes: status.contributes,
        error: null,
        needsConfirmation: null,
        disabledAt: null,
      })
    }
    packs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const items: Record<string, WireItem[]> = {}
    for (const item of registry.items()) (items[item.category] ??= []).push(wire(item))
    return { revision, installable: manager !== null, packs, items }
  }

  const view = async (): Promise<PacksView> => {
    if (cache && cache.revision === revisionNow()) return cache.view
    const revisionBefore = revisionNow()
    const built = await build()
    if (built.revision === revisionBefore) cache = { revision: built.revision, view: built }
    return built
  }

  async function cancelPending(): Promise<void> {
    const current = pending
    if (!current) return
    pending = null
    clearTimeout(current.timer)
    current.decide(false)
    await current.done.catch(() => undefined)
  }

  /** 装与重新确认共用：manager 的 confirm 回调挂起，把 inspection 交给调用方；decide 再放行。 */
  async function begin(
    spec: string,
    run: (confirm: (inspection: PackInspection) => Promise<boolean>) => Promise<{ installed: boolean; name?: string }>,
  ): Promise<AddStart> {
    if (!manager) throw new PackError('没有数据目录，不能装扩展包（桌面版与网页版有）')
    return exclusive(async () => {
      // 只有一个 ui 在用：上一个没答复的（关了窗、刷新了页面）就当取消，新的接着装（#2087 审阅 3）。
      if (pending) await cancelPending()
      let offered!: (inspection: PackInspection) => void
      const inspected = new Promise<PackInspection>((resolve) => (offered = resolve))
      let decide!: (approve: boolean) => void
      const decision = new Promise<boolean>((resolve) => (decide = resolve))
      const done = run(async (inspection) => {
        offered(inspection)
        return decision
      })
      // 确认之前就失败（pnpm 装不上、清单不合格）：错误原样抛给调用方。
      const first = await Promise.race([
        inspected.then((inspection) => ({ inspection })),
        done.then(
          () => ({ inspection: null }),
          (error: unknown) => {
            throw error
          },
        ),
      ])
      if (!first.inspection) throw new PackError('安装在确认之前就结束了')
      const id = `add-${Math.random().toString(36).slice(2, 10)}`
      const timer = setTimeout(() => decide(false), CONFIRM_TIMEOUT_MS)
      pending = { id, spec, decide, done, timer }
      // 等人时 busy 不占着：确认的那一步自己再占。
      busy = false
      return { id, inspection: first.inspection }
    })
  }

  return {
    registry,
    async start() {
      const failures: { name: string; error: string }[] = []
      await readDisabled()
      if (options.builtinDir) {
        const entries = await readdir(options.builtinDir, { withFileTypes: true }).catch(() => [])
        for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
          const dir = await realpath(join(options.builtinDir, entry.name))
          builtinDirs.add(dir)
          if (await skipped(dir, true)) continue
          try {
            await registry.load(dir)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            failures.push({ name: entry.name, error: message })
            await remember(dir, entry.name, true, message)
          }
        }
      }
      if (manager) {
        const failed = await manager.start()
        failures.push(...failed)
        for (const failure of failed)
          if (options.root)
            await remember(join(options.root, 'node_modules', failure.name), failure.name, false, failure.error)
        // 测试换进来的管理器不认 skip：装上了的停用包在这里卸下（正式的管理器启动时就跳过了）。
        for (const status of registry.list())
          if (wanted.has(status.id) && !off.has(status.id)) {
            off.set(status.id, { id: status.id, dir: status.dir, version: status.version, builtin: false })
            await registry.unload(status.id)
          }
      }
      for (const failure of failures) options.log?.(`扩展包 ${failure.name} 没装上：${failure.error}`)
      return failures
    },
    view,
    async wait(after, timeoutMs, signal) {
      if (revisionNow() > after) return view()
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          waiters.delete(finish)
          signal?.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, timeoutMs)
        waiters.add(finish)
        signal?.addEventListener('abort', finish)
      })
      return view()
    },
    add(spec) {
      return begin(spec, (confirm) =>
        manager!.add(spec, confirm).then((r) => ({ installed: r.installed, name: r.installed ? r.name : undefined })),
      )
    },
    reconfirm(name) {
      return begin(name, (confirm) => manager!.confirm(name, confirm).then((r) => ({ installed: r.confirmed, name })))
    },
    async decide(id, approve) {
      const current = pending
      if (!current || current.id !== id) throw new PackGoneError('没有在等确认的安装（可能已超时或已被取消）')
      pending = null
      clearTimeout(current.timer)
      busy = true
      try {
        current.decide(approve)
        const result = await current.done
        changed()
        return { installed: result.installed, name: result.installed ? (result.name ?? null) : null }
      } finally {
        busy = false
      }
    },
    async remove(name) {
      if (!manager) throw new PackError('没有数据目录，不能卸载扩展包')
      // 停用着或装载失败的包卸掉以后，列表里也不再列它，停用记录一并清掉。真实目录要在卸之前解：卸完链接就没了。
      const dir = options.root ? join(options.root, 'node_modules', name) : ''
      const real = await realpath(dir).catch(() => dir)
      await exclusive(async () => {
        await manager.remove(name)
        const gone: string[] = []
        for (const map of [off, broken])
          for (const [id, item] of map)
            if (item.dir === dir || item.dir === real) {
              map.delete(id)
              gone.push(id)
            }
        changed()
        for (const id of gone) await record(id, null)
      })
    },
    async setEnabled(id, enabled) {
      await exclusive(async () => {
        if (unreadable) throw new PackError(unreadable)
        if (!enabled) {
          if (off.has(id)) return
          const status = registry.list().find((item) => item.id === id)
          const failed = broken.get(id)
          if (!status && !failed) throw new PackError(`没有扩展包 ${id}`)
          const dir = status?.dir ?? failed!.dir
          const builtin = [...builtinDirs].some((root) => dir === root || dir.startsWith(`${root}/`))
          await record(id, now())
          if (status) await registry.unload(id)
          broken.delete(id)
          off.set(id, { id, dir, version: status?.version ?? failed?.version ?? null, builtin })
          return changed()
        }
        const item = off.get(id) ?? broken.get(id)
        if (!item) {
          const status = registry.list().find((entry) => entry.id === id)
          if (status?.state === 'active') return
          if (status?.state === 'failed' && status.needsConfirmation)
            throw new PackError('这个扩展要的权限变了，先在详情里「查看并确认」')
          throw new PackError(`没有停用的扩展包 ${id}`)
        }
        await record(id, null)
        off.delete(id)
        broken.delete(id)
        // 装过的包按 profile 里人确认过的权限装（权限比确认过的多就停在「待确认」）；内置包不问权限。
        const name = item.builtin ? null : ((await names()).get(item.dir) ?? null)
        const confirmed = name ? (await manager?.list())?.find((entry) => entry.name === name)?.confirmed : undefined
        try {
          await registry.load(item.dir, confirmed ? { confirmed } : {})
        } catch (error) {
          if (!registry.list().some((entry) => entry.id === id))
            broken.set(id, { ...item, error: error instanceof Error ? error.message : String(error) })
        }
        changed()
      })
    },
    async close() {
      if (pending) {
        clearTimeout(pending.timer)
        pending.decide(false)
        await pending.done.catch(() => undefined)
        pending = null
      }
      for (const wake of Array.from(waiters)) wake()
      await registry.dispose()
    },
  }
}
