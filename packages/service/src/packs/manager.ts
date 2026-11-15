// SPDX-License-Identifier: AGPL-3.0-only
// 扩展包的安装、卸载、列出、dump（决策记录 0052，#2057）。
// 做法照 DeepSeek Harness 的 plugin-manager 与 app-boot（deepseek-ai/deepseek-harness，MIT，提交 39163dd，2026-11-15 读）：
// 经 pnpm 装进数据目录里一个专用的 package.json（`pnpm add <spec> --dir`），profile 是一份 YAML 列出叠哪些包，补丁文件按行改配置，--dump 打出每一行来自哪一层。
// 没搬的：DSH 的 git 传输探测（HTTPS 不通改 SSH）、构建批准、更新与版本比较、GitHub 连接检查——我们的包只放声明与 WASM，不构建；这些等有用到再加。
// 安全：pnpm 以 --ignore-scripts 装，装的过程不跑任何包里的脚本；权限给人看、人确认之后才登记。装载层碰不到网关、台账、密钥库（0029）：这个文件只引入注册表与 yaml。
import { execFile } from 'node:child_process'
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { parseInstallSpec } from './install-spec.ts'
import { PackError, type PackInspection, type PackPatch, type PackRegistry } from './types.ts'

export const PROFILE_NAME = 'default'

/** 命令的执行：默认调 pnpm；测试可以换。 */
export type CommandRunner = (command: string, args: readonly string[], cwd: string) => Promise<void>

/** 装之前问人：给出包、权限，返回是否同意。 */
export type Confirm = (inspection: PackInspection) => Promise<boolean>

const profileSchema = z.object({ packs: z.array(z.string()).default([]) }).strict()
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
    execFile(command, [...args], { cwd, timeout: 10 * 60_000 }, (error, _stdout, stderr) => {
      if (error) reject(new PackError(`${command} ${args.join(' ')} 失败：${stderr.trim() || error.message}`))
      else resolve()
    })
  })

export type PackManager = {
  /** 按 profile 装载已装的包；单个包装不上只记下，不影响别的。返回失败清单。 */
  start(): Promise<{ name: string; error: string }[]>
  add(
    spec: string,
    confirm: Confirm,
  ): Promise<{ installed: false } | { installed: true; inspection: PackInspection; name: string }>
  remove(name: string): Promise<void>
  /** 重读补丁文件。 */
  applyPatch(): Promise<void>
  /** profile 里的包名。 */
  installed(): Promise<string[]>
  /** 可读的 --dump 文本。 */
  dump(): Promise<string>
}

export function createPackManager(options: { root: string; registry: PackRegistry; run?: CommandRunner }): PackManager {
  const { root, registry } = options
  const run = options.run ?? defaultRunner
  const profilePath = join(root, 'profiles', `${PROFILE_NAME}.yaml`)
  const patchPath = join(root, 'patch.yaml')
  const dirOf = (name: string) => join(root, 'node_modules', name)

  async function readOptional(path: string): Promise<string | undefined> {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }
  }
  /** 先写临时文件再改名，写到一半断电不会留下半份 profile。 */
  async function writeAtomic(path: string, text: string): Promise<void> {
    const temp = `${path}.tmp`
    await writeFile(temp, text, { mode: 0o600 })
    await rename(temp, path)
  }
  async function readProfile(): Promise<string[]> {
    const text = await readOptional(profilePath)
    if (text === undefined) return []
    const parsed = profileSchema.safeParse(parse(text) ?? {})
    if (!parsed.success)
      throw new PackError(
        `${profilePath} 写得不对：${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('；')}`,
      )
    return parsed.data.packs
  }
  async function writeProfile(packs: string[]): Promise<void> {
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
    const pkg = JSON.parse((await readOptional(join(root, 'package.json'))) ?? '{}') as {
      dependencies?: Record<string, string>
    }
    return pkg.dependencies ?? {}
  }
  async function ensureRoot(): Promise<void> {
    await mkdir(root, { recursive: true })
    if ((await readOptional(join(root, 'package.json'))) === undefined)
      await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'katana-packs', private: true }, null, 2))
  }
  const pnpm = (args: string[]) => run('pnpm', [...args, '--ignore-scripts', '--dir', root], root)

  return {
    async start() {
      await ensureRoot()
      registry.setPatch(await readPatch())
      const failures: { name: string; error: string }[] = []
      for (const name of await readProfile()) {
        try {
          await registry.load(dirOf(name))
        } catch (error) {
          failures.push({ name, error: error instanceof Error ? error.message : String(error) })
        }
      }
      return failures
    },

    async add(spec, confirm) {
      const parsed = parseInstallSpec(spec)
      await ensureRoot()
      const before = await dependencies()
      await pnpm(['add', parsed.spec])
      const after = await dependencies()
      const name = Object.keys(after).find((key) => before[key] !== after[key])
      const rollback = async () => {
        if (name !== undefined) await pnpm(['remove', name]).catch(() => undefined)
      }
      if (name === undefined) throw new PackError(`pnpm 装完后依赖没有变化，没找到装进来的包：${spec}`)
      try {
        const inspection = await registry.inspect(dirOf(name))
        if (!(await confirm(inspection))) {
          await rollback()
          return { installed: false }
        }
        await registry.load(dirOf(name))
        const packs = await readProfile()
        if (!packs.includes(name)) await writeProfile([...packs, name])
        return { installed: true, inspection, name }
      } catch (error) {
        const loaded = registry.list().find((status) => status.dir === dirOf(name))
        if (loaded) await registry.unload(loaded.id).catch(() => undefined)
        await rollback()
        throw error
      }
    },

    async remove(name) {
      const packs = await readProfile()
      if (!packs.includes(name)) throw new PackError(`没有装扩展包 ${name}（已装：${packs.join('、') || '无'}）`)
      const real = await realpath(dirOf(name)).catch(() => undefined)
      const loaded = registry.list().find((status) => status.dir === real || status.dir === dirOf(name))
      if (loaded) await registry.unload(loaded.id)
      await pnpm(['remove', name])
      await writeProfile(packs.filter((item) => item !== name))
    },

    async applyPatch() {
      registry.setPatch(await readPatch())
    },

    installed: readProfile,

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
