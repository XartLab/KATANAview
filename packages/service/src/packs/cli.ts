// SPDX-License-Identifier: AGPL-3.0-only
// `katana packs add <spec> | remove <name> | list | --dump`（决策记录 0052，#2057）。
// 命令的形状照 DeepSeek Harness 的 `dsh plugin add` 与 `--dump-config`（MIT，2026-11-15 读）。
// 运行：pnpm --filter @katanaview/service katana packs list [--data-dir <目录>]
import { createInterface } from 'node:readline/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultDataDir } from '../data-dir.ts'
import { createDefaultPackRegistry } from './index.ts'
import { createPackManager, type Confirm } from './manager.ts'
import { PackError, type PackInspection } from './types.ts'

const USAGE = `用法：
  katana packs add <github:owner/repo#ref | npm 名 | 绝对路径> [--yes]
  katana packs remove <包名>
  katana packs confirm <包名>   包申请的权限变了之后，重新确认
  katana packs list
  katana packs --dump
  katana packs schema          打印清单的 JSON Schema（给扩展作者的编辑器补全）
选项：--data-dir <目录>  服务的数据目录（默认同服务）；--yes  不问，直接同意（测试用）`

export function describePermissions(inspection: PackInspection): string {
  const { network, runner } = inspection.permissions
  const contributes = Object.entries(inspection.contributes).map(([name, count]) => `${name} ${count}`)
  return [
    `扩展包 ${inspection.id}@${inspection.version}`,
    `  登记：${contributes.join('、') || '无'}`,
    `  要连的网络域名：${network.length ? network.join('、') : '无'}`,
    `  要起的运行器命令：${runner.length ? runner.join('、') : '无'}`,
    '  它永远不能下单、读账户、读密钥。',
    // 带前端代码部件的包（决策记录 0053）：说清楚浏览器能管住什么、管不住什么，不说「拦住了」。
    ...((inspection.contributes.widgets ?? 0) > 0
      ? [
          '  它带前端代码部件：部件能读到你允许它读的行情与分析数据；浏览器无法完全阻止它把这些数据带出本机（页面跳转、WebRTC 拦不住，只能检测）。',
          '  部件自己联网只能去上面声明的域名（fetch、WebSocket 等）。',
        ]
      : []),
  ].join('\n')
}

/** 装的时候给人看权限并问一句；`yes` 才跳过问（测试与脚本用，醒目写明）。katana packs 与 katana-pack dev 共用同一个确认。 */
export function makeConfirm(out: (text: string) => void, yes: boolean): Confirm {
  return async (inspection) => {
    out(describePermissions(inspection))
    if (yes) {
      out('!! 已加 --yes：跳过了上面这些权限的确认，包要的网络域名与运行器命令都已默认同意。')
      return true
    }
    if (!process.stdin.isTTY) {
      out('没有终端可以确认；确认过的话加 --yes。')
      return false
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    const answer = await rl.question('装吗？[y/N] ')
    rl.close()
    return /^y(es)?$/i.test(answer.trim())
  }
}

export async function main(argv: string[], out: (text: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'data-dir': { type: 'string' },
      yes: { type: 'boolean' },
      dump: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  const [group, action, target] = positionals
  if (values.help || group !== 'packs' || (!values.dump && !action)) {
    out(USAGE)
    return values.help ? 0 : 2
  }
  if (action === 'schema') {
    const schemaRegistry = createDefaultPackRegistry()
    out(JSON.stringify(schemaRegistry.jsonSchema(), null, 2))
    await schemaRegistry.dispose()
    return 0
  }
  const dataDir = values['data-dir'] ?? defaultDataDir()
  const registry = createDefaultPackRegistry({ profile: 'default' })
  const manager = createPackManager({ root: join(dataDir, 'packs'), registry })
  const ask = makeConfirm(out, values.yes === true)
  try {
    const failures = await manager.start()
    for (const failure of failures) out(`装不上 ${failure.name}：${failure.error}`)
    if (values.dump || action === 'dump') out(await manager.dump())
    else if (action === 'list') {
      const listing = await manager.list()
      out(listing.length ? listing.map((item) => `${item.name}  ${item.state}`).join('\n') : '没有装扩展包')
    } else if (action === 'add' && target) {
      const result = await manager.add(target, ask)
      out(result.installed ? `已装 ${result.name}` : '没有装（未确认）')
      if (!result.installed) return 1
    } else if (action === 'confirm' && target) {
      const result = await manager.confirm(target, ask)
      out(result.confirmed ? `已确认 ${target}` : '没有确认')
      if (!result.confirmed) return 1
    } else if (action === 'remove' && target) {
      await manager.remove(target)
      out(`已卸载 ${target}`)
    } else {
      out(USAGE)
      return 2
    }
    return 0
  } catch (error) {
    out(error instanceof PackError ? error.message : `出错：${error instanceof Error ? error.message : String(error)}`)
    return 1
  } finally {
    await registry.dispose()
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href)
  process.exitCode = await main(process.argv.slice(2))
