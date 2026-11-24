// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包的管理口（决策记录 0055，#2058）：把装载层（注册表 + 安装管理器）接进服务，给前端「列扩展」「按类别取登记项」「装」「卸」，
// 登记表变了让等着的请求醒来（长轮询，见 route.ts）。内置包（随应用发的，builtin-dir.ts）与装进数据目录的包走同一个注册表、同一条装载路径。
// 装是两步：先 pnpm 装进来并读清单，把权限交给人；人确认之后才登记（manager.add 的 confirm 回调在这里挂起，等 decide）。
import { readdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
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
  state: 'active' | 'failed'
  builtin: boolean
  name: string | null
  markets: readonly string[]
  permissions: PackPermissions
  contributes: Readonly<Record<string, number>>
  error: string | null
  /** 清单要的权限比人确认过的多：包没装载，等人在设置里重新确认（#2057 的 needsConfirmation）。 */
  needsConfirmation: PackPermissions | null
}

export type WireItem = { id: string; pack: string; data: unknown }

export type PacksView = {
  revision: number
  /** 没有数据目录（或没有 pnpm 管理器）时不能装卸，只有内置包。 */
  installable: boolean
  packs: PackEntry[]
  items: Record<string, WireItem[]>
}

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
  close(): Promise<void>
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
}): PackAdmin {
  const registry = createDefaultPackRegistry(
    { profile: 'default', ...(options.watch ? { watch: true } : {}) },
    options.runners,
  )
  const manager = options.root
    ? (options.manager?.(registry, options.root) ?? createPackManager({ root: options.root, registry }))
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
      })
    }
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
      if (options.builtinDir) {
        const entries = await readdir(options.builtinDir, { withFileTypes: true }).catch(() => [])
        for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
          const dir = await realpath(join(options.builtinDir, entry.name))
          builtinDirs.add(dir)
          try {
            await registry.load(dir)
          } catch (error) {
            failures.push({ name: entry.name, error: error instanceof Error ? error.message : String(error) })
          }
        }
      }
      if (manager) failures.push(...(await manager.start()))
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
      await exclusive(() => manager.remove(name))
      changed()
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
