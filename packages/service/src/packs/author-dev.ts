// SPDX-License-Identifier: AGPL-3.0-only
// `katana-pack dev` 的装与重载（#2060，独立审 2123 第 1、2 条）：
// - 权限确认走跟 `katana packs add` 同一个 Confirm（列出 network 与 runner，人确认才写 profile）；只有显式 --yes 才跳过；
// - 已装的包（按包目录的真实路径或清单 id 认）只重载，不重装；包申请的权限比确认过的多，就走 manager.confirm 重新确认；
// - pnpm 失败把它的原文带出来，本机路径抹掉。
import { readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CommandRunner, Confirm } from './manager.ts'
import { createPackManager } from './manager.ts'
import { createDefaultPackRegistry } from './index.ts'
import { PackError } from './types.ts'

/** 把文字里的本机路径换成占位：目录、数据目录、家目录（长的先换）。 */
export function scrubPaths(text: string, paths: ReadonlyArray<readonly [string, string]>): string {
  let out = text
  for (const [path, label] of [...paths].filter(([path]) => path.length > 1).sort((a, b) => b[0].length - a[0].length))
    out = out.split(path).join(label)
  return out
}

export type DevResult =
  | { state: 'installed'; id: string }
  | { state: 'reloaded'; id: string }
  | { state: 'declined'; id: string }
  | { state: 'failed'; id: string | null; message: string }

export async function devInstall(
  dir: string,
  options: { dataDir: string; confirm: Confirm; run?: CommandRunner; out?: (text: string) => void },
): Promise<DevResult> {
  const root = join(options.dataDir, 'packs')
  const registry = createDefaultPackRegistry({ profile: 'default' })
  const manager = createPackManager({ root, registry, ...(options.run ? { run: options.run } : {}) })
  const real = await realpath(dir).catch(() => dir)
  const scrub = (text: string) =>
    scrubPaths(text, [
      [real, '<包目录>'],
      [dir, '<包目录>'],
      [options.dataDir, '<数据目录>'],
      [homedir(), '~'],
    ])
  let id: string | null = null
  try {
    const manifest = JSON.parse(await readFile(join(real, 'package.json'), 'utf8')) as { name?: string }
    const failures = await manager.start()
    for (const failure of failures) options.out?.(`装不上 ${failure.name}：${scrub(failure.error)}`)
    const existing = registry.list().find((status) => status.dir === real)
    const inspection = await registry.inspect(real)
    id = inspection.id
    const known = existing ?? registry.list().find((status) => status.id === inspection.id)
    const listed = (await manager.list()).find((item) => item.name === manifest.name)
    if (known || listed) {
      // 已装：不重装（pnpm add 对已装的 link 会失败），重读目录；权限比确认过的多就重新确认。
      const name = manifest.name!
      if (known?.state === 'failed' && known.needsConfirmation) {
        const result = await manager.confirm(name, options.confirm)
        return result.confirmed ? { state: 'reloaded', id } : { state: 'declined', id }
      }
      if (known) {
        const status = await registry.reload(known.id)
        if (status.state === 'failed') return { state: 'failed', id, message: scrub(status.error) }
      } else {
        // profile 里有、这次没装上（比如上次的包坏了）：用 confirm 重新走一遍装载。
        const result = await manager.confirm(name, options.confirm)
        if (!result.confirmed) return { state: 'declined', id }
      }
      return { state: 'reloaded', id }
    }
    const result = await manager.add(`link:${real}`, options.confirm)
    return result.installed ? { state: 'installed', id } : { state: 'declined', id }
  } catch (error) {
    const message = error instanceof PackError || error instanceof Error ? error.message : String(error)
    return { state: 'failed', id, message: scrub(message) }
  } finally {
    await registry.dispose().catch(() => undefined)
  }
}
