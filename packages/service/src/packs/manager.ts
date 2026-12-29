// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包的安装、卸载、确认权限、列出、dump（决策记录 0052，#2057）。
// 做法照 DeepSeek Harness 的 plugin-manager 与 app-boot（deepseek-ai/deepseek-harness，MIT，提交 39163dd，2026-11-15 读）：
// 经 pnpm 装进数据目录里一个专用的 package.json（`pnpm add <spec> --dir`），profile 是一份 YAML 列出叠哪些包，补丁文件按行改配置，--dump 打出每一行来自哪一层。
// 没搬的：DSH 的 git 传输探测（HTTPS 不通改 SSH）、构建批准、更新与版本比较、GitHub 连接检查——我们的包只放声明与 WASM，不构建；这些等有用到再加。
// 安全：数据目录里的 `.npmrc` 写 `ignore-scripts=true`，这个目录里任何 pnpm 命令（包括人手动跑的）都不执行包里的脚本；
// 权限给人看、人确认之后才登记，确认过的权限记在 profile 里，之后包申请得更多就不再装载，等人重新确认。装载层碰不到网关、台账、密钥库（0029）：这个文件只引入注册表与 yaml。
//
// 可恢复：改 profile 与 pnpm 依赖是两处，中间进程被杀会留下半截。所以每次改动先写「意图」（intent.json：做什么、动手前依赖是什么样），
// 做完提交再删；启动和下一次 add / remove 开头先按意图修复（回滚没提交的安装、把没做完的卸载做完），所以同名重试能恢复。
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { parseInstallSpec } from './install-spec.ts'
import { LIMITS } from './limits.ts'
import { execPnpm } from './pnpm-exec.ts'
import { PackError, type PackInspection, type PackPatch, type PackPermissions, type PackRegistry } from './types.ts'
import { parseJsonUnknown, parseJsonWith } from '../safe-json.ts'

export const PROFILE_NAME = 'default'

/** 命令的执行：默认调 pnpm；测试可以换。 */
export type CommandRunner = (command: string, args: readonly string[], cwd: string) => Promise<void>

/** 装之前问人：给出包、权限，返回是否同意。 */
export type Confirm = (inspection: PackInspection) => Promise<boolean>

const permissionsSchema = z
  .object({ network: z.array(z.string()).default([]), runner: z.array(z.string()).default([]) })
  .strict()
const profileSchema = z
  .object({ packs: z.array(z.object({ name: z.string().min(1), confirmed: permissionsSchema }).strict()).default([]) })
  .strict()
type ProfileEntry = z.infer<typeof profileSchema>['packs'][number]

const intentSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), spec: z.string(), before: z.record(z.string(), z.string()) }).strict(),
  z.object({ op: z.literal('remove'), name: z.string() }).strict(),
])
type Intent = z.infer<typeof intentSchema>

const patchSchema = z
  .record(
    z.string(),
    z.object({ disabled: z.boolean().optional(), set: z.record(z.string(), z.unknown()).optional() }).strict(),
  )
  .superRefine((rows, context) => {
    for (const key of Object.keys(rows))
      if (!/^[^/]+\/[^/]+\/.+$/.test(key))
        context.addIssue({ code: 'custom', path: [key], message: '键要写成「类别/包/项 id」' })
  })

export const defaultRunner: CommandRunner = (command, args, cwd) =>
  new Promise((resolve, reject) => {
    execPnpm(args, { cwd, timeout: LIMITS.pnpmTimeoutMs }).then(
      () => resolve(),
      (error: Error & { stderr?: string }) =>
        reject(new PackError(`${command} ${args.join(' ')} 失败：${error.stderr?.trim() || error.message}`)),
    )
  })

export type PackListing = { name: string; confirmed: PackPermissions; state: string }

export type PackManager = {
  /** 先按意图修复，再按 profile 装载已装的包；单个包装不上只记下，不影响别的。返回失败清单。 */
  start(): Promise<{ name: string; error: string }[]>
  add(
    spec: string,
    confirm: Confirm,
  ): Promise<{ installed: false } | { installed: true; inspection: PackInspection; name: string }>
  remove(name: string): Promise<void>
  /** 包申请的权限变了之后，人重新确认：给出新的权限，同意就记下并装载。 */
  confirm(name: string, confirm: Confirm): Promise<{ confirmed: boolean }>
  /** 重读补丁文件。 */
  applyPatch(): Promise<void>
  /** profile 里的包，带状态。 */
  list(): Promise<PackListing[]>
  /** 可读的 --dump 文本。 */
  dump(): Promise<string>
}

export function createPackManager(options: {
  root: string
  registry: PackRegistry
  run?: CommandRunner
  /**
   * 启动时跳过的包（#2783，人在设置里停用的）：给包目录，回真就不装载。停用记在哪、怎么列出来归管理口（admin.ts），这里只是不装。
   */
  skip?: (dir: string) => Promise<boolean>
}): PackManager {
  const { root, registry } = options
  const run = options.run ?? defaultRunner
  const profilePath = join(root, 'profiles', `${PROFILE_NAME}.yaml`)
  const patchPath = join(root, 'patch.yaml')
  const intentPath = join(root, 'intent.json')
  const dirOf = (name: string) => join(root, 'node_modules', name)

  async function readOptional(path: string): Promise<string | undefined> {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  /** 先写临时文件再改名，写到一半断电不会留下半份文件。 */
  async function writeAtomic(path: string, text: string): Promise<void> {
    const temp = `${path}.tmp`
    await writeFile(temp, text, { mode: 0o600 })
    await rename(temp, path)
  }
  async function readProfile(): Promise<ProfileEntry[]> {
    const text = await readOptional(profilePath)
    if (text === undefined) return []
    const parsed = profileSchema.safeParse(parse(text) ?? {})
    if (!parsed.success)
      throw new PackError(
        `${profilePath} 写得不对：${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('；')}`,
      )
    return parsed.data.packs
  }
  async function writeProfile(packs: ProfileEntry[]): Promise<void> {
    await mkdir(join(root, 'profiles'), { recursive: true })
    await writeAtomic(profilePath, stringify({ packs }))
  }
  async function readPatch(): Promise<PackPatch> {
    const text = await readOptional(patchPath)
    if (text === undefined) return {}
    const parsed = patchSchema.safeParse(parse(text) ?? {})
    if (!parsed.success)
      throw new PackError(
        `${patchPath} 写得不对`,
        parsed.error.issues.map((i) => `${i.path.join('.') || '(根)'}：${i.message}`),
      )
    return parsed.data as PackPatch
  }
  async function dependencies(): Promise<Record<string, string>> {
    const pkg = parseJsonUnknown((await readOptional(join(root, 'package.json'))) ?? '{}') as {
      dependencies?: Record<string, string>
    }
    return pkg.dependencies ?? {}
  }
  async function readIntent(): Promise<Intent | undefined> {
    const text = await readOptional(intentPath)
    if (text === undefined) return undefined
    return parseJsonWith(text, intentSchema)
  }
  const writeIntent = (intent: Intent) => writeAtomic(intentPath, JSON.stringify(intent))
  const clearIntent = () => rm(intentPath, { force: true })

  async function ensureRoot(): Promise<void> {
    await mkdir(root, { recursive: true })
    if ((await readOptional(join(root, 'package.json'))) === undefined)
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'katana-packs', private: true }, null, 2))
    // 这个目录里所有 pnpm 命令都不跑包里的脚本（remove、人手动跑的也一样），不靠每条命令各自带参数。
    if ((await readOptional(join(root, '.npmrc'))) === undefined)
      await writeFile(join(root, '.npmrc'), 'ignore-scripts=true\n')
  }
  const pnpm = (args: string[]) => run('pnpm', [...args, '--dir', root], root)

  /** 把依赖恢复成动手前的样子：新增的删掉，被换掉的装回原来的。失败照实报，不吞。 */
  async function restore(before: Record<string, string>): Promise<void> {
    const now = await dependencies()
    const profile = new Set((await readProfile()).map((entry) => entry.name))
    const problems: string[] = []
    for (const [name, value] of Object.entries(now)) {
      try {
        if (!(name in before)) {
          if (!profile.has(name)) await pnpm(['remove', name])
        } else if (before[name] !== value) await pnpm(['add', `${name}@${before[name]}`, '--ignore-scripts'])
      } catch (error) {
        problems.push(`${name}：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (problems.length > 0)
      throw new PackError(
        `没撤干净，请手动处理（在 ${root} 里 pnpm remove 对应的包）；下次 add / start 会再试一次`,
        problems,
      )
  }

  /** 按没做完的意图修复：没提交的安装回滚，没做完的卸载做完。 */
  async function recover(): Promise<void> {
    const intent = await readIntent()
    if (!intent) return
    if (intent.op === 'add') await restore(intent.before)
    else {
      const profile = await readProfile()
      const real = await realpath(dirOf(intent.name)).catch(() => undefined)
      const loaded = registry.list().find((status) => status.dir === real || status.dir === dirOf(intent.name))
      if (loaded) await registry.unload(loaded.id)
      if (intent.name in (await dependencies())) await pnpm(['remove', intent.name])
      await writeProfile(profile.filter((entry) => entry.name !== intent.name))
    }
    await clearIntent()
  }

  const toConfirmed = (permissions: PackPermissions): ProfileEntry['confirmed'] => ({
    network: [...permissions.network],
    runner: [...permissions.runner],
  })

  return {
    async start() {
      await ensureRoot()
      const failures: { name: string; error: string }[] = []
      try {
        await recover()
      } catch (error) {
        failures.push({ name: '(未完成的操作)', error: error instanceof Error ? error.message : String(error) })
      }
      registry.setPatch(await readPatch())
      for (const entry of await readProfile()) {
        try {
          if (await options.skip?.(dirOf(entry.name))) continue
          await registry.load(dirOf(entry.name), { confirmed: entry.confirmed })
        } catch (error) {
          failures.push({ name: entry.name, error: error instanceof Error ? error.message : String(error) })
        }
      }
      return failures
    },

    async add(spec, confirm) {
      const parsed = parseInstallSpec(spec)
      await ensureRoot()
      await recover()
      const installed = await readProfile()
      if (parsed.kind === 'registry' && installed.some((entry) => entry.name === parsed.name))
        throw new PackError(`扩展包 ${parsed.name} 已经装了；要换版本或来源，先 katana packs remove ${parsed.name}`)
      const before = await dependencies()
      await writeIntent({ op: 'add', spec: parsed.spec, before })
      let committed = false
      try {
        await pnpm(['add', parsed.spec, '--ignore-scripts'])
        const after = await dependencies()
        const name = Object.keys(after).find((key) => before[key] !== after[key])
        if (name === undefined)
          // 开头已经按意图清掉了半截的安装，所以依赖没变就是这个来源早已装着。
          throw new PackError(
            `依赖没有变化：这个来源已经装过了（${spec}）；要换版本或来源，先 katana packs remove <包名>`,
          )
        if (installed.some((entry) => entry.name === name)) {
          // 本地路径、git 这类写法要装完才知道包名：已经装着的不能被换掉，原样恢复并报错。
          throw new PackError(`扩展包 ${name} 已经装了；要换版本或来源，先 katana packs remove ${name}`)
        }
        const inspection = await registry.inspect(dirOf(name))
        if (!(await confirm(inspection))) {
          await restore(before)
          await clearIntent()
          return { installed: false }
        }
        await registry.load(dirOf(name), { confirmed: inspection.permissions })
        try {
          await writeProfile([...installed, { name, confirmed: toConfirmed(inspection.permissions) }])
        } catch (error) {
          await registry.unload(inspection.id)
          throw error
        }
        committed = true
        await clearIntent()
        return { installed: true, inspection, name }
      } catch (error) {
        if (!committed) {
          try {
            await restore(before)
            await clearIntent()
          } catch (rollbackError) {
            // 回滚失败要让人知道；意图留着，下次 add / start 再修。
            const message = error instanceof Error ? error.message : String(error)
            throw new PackError(`${message}\n回滚也失败了：${(rollbackError as Error).message}`)
          }
        }
        throw error
      }
    },

    async remove(name) {
      await ensureRoot()
      await recover()
      const packs = await readProfile()
      if (!packs.some((entry) => entry.name === name))
        throw new PackError(`没有装扩展包 ${name}（已装：${packs.map((entry) => entry.name).join('、') || '无'}）`)
      await writeIntent({ op: 'remove', name })
      const real = await realpath(dirOf(name)).catch(() => undefined)
      const loaded = registry.list().find((status) => status.dir === real || status.dir === dirOf(name))
      if (loaded) await registry.unload(loaded.id)
      await pnpm(['remove', name])
      await writeProfile(packs.filter((entry) => entry.name !== name))
      await clearIntent()
    },

    async confirm(name, confirm) {
      const packs = await readProfile()
      const entry = packs.find((item) => item.name === name)
      if (!entry) throw new PackError(`没有装扩展包 ${name}`)
      const inspection = await registry.inspect(dirOf(name))
      if (!(await confirm(inspection))) return { confirmed: false }
      const confirmed = toConfirmed(inspection.permissions)
      await writeProfile(packs.map((item) => (item.name === name ? { name, confirmed } : item)))
      const existing = registry.list().find((status) => status.id === inspection.id)
      if (existing) await registry.reload(inspection.id, { confirmed })
      else await registry.load(dirOf(name), { confirmed })
      return { confirmed: true }
    },

    async applyPatch() {
      registry.setPatch(await readPatch())
    },

    async list() {
      const out: PackListing[] = []
      for (const entry of await readProfile()) {
        const real = await realpath(dirOf(entry.name)).catch(() => dirOf(entry.name))
        const status = registry.list().find((item) => item.dir === real)
        out.push({
          name: entry.name,
          confirmed: entry.confirmed,
          state: !status ? '未装载' : status.state === 'active' ? 'active' : `FAILED：${status.error.split('\n')[0]}`,
        })
      }
      return out
    },

    async dump() {
      const patch = await readPatch()
      const lines = [
        `profile ${PROFILE_NAME}（${profilePath}）`,
        `补丁文件 ${patchPath}${Object.keys(patch).length ? '' : '（空或不存在）'}`,
        '',
      ]
      for (const status of registry.list()) {
        lines.push(
          status.state === 'active'
            ? `包 ${status.id}@${status.version}  active  network=[${status.permissions.network.join(', ')}] runner=[${status.permissions.runner.join(', ')}]`
            : `包 ${status.id}  FAILED  ${status.error.split('\n')[0]}`,
        )
      }
      lines.push('')
      const rows = registry
        .dump()
        .sort((a, b) => `${a.category}/${a.pack}/${a.id}`.localeCompare(`${b.category}/${b.pack}/${b.id}`))
      for (const row of rows)
        lines.push(
          `${`${row.category}/${row.pack}/${row.id}`.padEnd(48)} ${row.layers.join(' > ')}${row.disabled ? '  [被补丁摘掉]' : ''}`,
        )
      const known = new Set(rows.map((row) => `${row.category}/${row.pack}/${row.id}`))
      for (const key of Object.keys(patch))
        if (!known.has(key)) lines.push(`补丁行 ${key} 没有对上任何登记项（拼错了，或那个包没装）`)
      return lines.join('\n')
    },
  }
}
