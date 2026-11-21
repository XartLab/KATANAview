// SPDX-License-Identifier: AGPL-3.0-only
// `katana-pack create | dev | check | pack`（#2060）：扩展作者用的命令行，装与卸载还是 `katana packs`（cli.ts）。
// 运行：pnpm --filter @katanaview/service katana-pack create <目录> [--id <包 id>] [--name <名字>]
import { watch } from 'node:fs'
import { register } from 'node:module'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { resolveAuthorDataDir } from './author-data-dir.ts'
import { devInstall } from './author-dev.ts'
import { makeConfirm } from './cli.ts'
import { PackError } from './types.ts'

const USAGE = `用法：
  katana-pack create <目录> [--id <包 id>] [--name <名字>] [--author <作者>]   从模板起一个包
  katana-pack check [目录] [--offline] [--params <JSON>]                        按清单 schema 校验，并试取一次每个数据集
  katana-pack dev [目录] [--data-dir <目录>] [--yes]                                 校验、列出要的权限并确认（--yes 才跳过）、用 link: 装进数据目录；已装就重载；之后每次存盘重新校验
      数据目录的取法：--data-dir > 环境变量 KATANA_DATA_DIR > 运行中的本机服务正在用的（pnpm dev:all）> 默认位置；用了哪个会打印出来
  katana-pack pack [目录] [--out <目录>] [--online]                              校验、编译部件（widgets-src/）、打成 tarball
热重载：开发入口（pnpm dev:all）总是监听，装进去的包存盘后自动重载；正式入口要 KATANA_PACKS_WATCH=1。`

// 数据源的映射用到市场包，它的代码引入不带扩展名（给打包器写的）：Node 直接跑要先登记解析钩子，同 standalone.ts。
register('../dev/ts-resolve.mjs', import.meta.url)
// `pnpm katana-pack <命令> <路径>` 由 pnpm 在包目录里跑，相对路径要按调用者的目录（INIT_CWD）解析。
const here = () => process.env.INIT_CWD || process.cwd()
const { checkPack, createPack, formatReport, packPack } = await import('./author.ts')

export async function main(argv: string[], out: (text: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      id: { type: 'string' },
      name: { type: 'string' },
      author: { type: 'string' },
      offline: { type: 'boolean' },
      online: { type: 'boolean' },
      params: { type: 'string' },
      out: { type: 'string' },
      'data-dir': { type: 'string' },
      once: { type: 'boolean' },
      yes: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  const [command, target] = positionals
  if (values.help || !command) {
    out(USAGE)
    return values.help ? 0 : 2
  }
  try {
    if (command === 'create') {
      if (!target) {
        out(USAGE)
        return 2
      }
      const made = await createPack(resolve(here(), target), {
        ...(values.id ? { id: values.id } : {}),
        ...(values.name ? { name: values.name } : {}),
        ...(values.author ? { author: values.author } : {}),
      })
      out(`已建 ${made.id}：${made.dir}（${made.files.length} 个文件）`)
      out(`下一步：katana-pack check ${made.dir}`)
      return 0
    }
    const dir = resolve(here(), target ?? '.')
    const params = values.params ? (JSON.parse(values.params) as Record<string, Record<string, unknown>>) : undefined
    if (command === 'check') {
      const report = await checkPack(dir, { offline: values.offline === true, ...(params ? { params } : {}) })
      out(formatReport(report))
      return report.ok ? 0 : 1
    }
    if (command === 'pack') {
      const tarball = await packPack(dir, resolve(here(), values.out ?? join(dir, 'dist-pack')), out, {
        offline: values.online !== true,
      })
      out(`已打包：${tarball}`)
      return 0
    }
    if (command === 'dev') {
      const first = await checkPack(dir, { offline: true })
      out(formatReport(first))
      if (!first.ok) return 1
      // 装进哪个数据目录：--data-dir > KATANA_DATA_DIR > 运行中的本机服务正在用的 > 默认位置（并提示，#2272）。
      const target = await resolveAuthorDataDir({ flag: values['data-dir'], cwd: here() })
      for (const line of target.notes) out(line)
      const dataDir = target.dir
      const result = await devInstall(dir, { dataDir, confirm: makeConfirm(out, values.yes === true), out })
      if (result.state === 'failed') {
        out(`失败：${result.message}`)
        return 1
      }
      if (result.state === 'declined') {
        out('没有装（未确认）；确认过的话加 --yes。')
        return 1
      }
      // --once 装完就退出，不再监听：只有会接着监听的才说「之后存盘即热重载」。
      const reload = values.once ? '' : '，之后存盘即热重载'
      out(
        result.state === 'installed'
          ? `已用 link: 装进 ${dataDir}；重启一次本机服务（pnpm dev:all）才会装载${reload}`
          : `${result.id} 已经装着，已重读目录（没有重装）`,
      )
      if (values.once) return 0
      out('监听中，Ctrl-C 退出')
      let timer: ReturnType<typeof setTimeout> | undefined
      watch(dir, { recursive: true }, (_event, name) => {
        if (name && /(^|[\\/])(node_modules|dist-pack)([\\/]|$)/.test(name)) return
        clearTimeout(timer)
        timer = setTimeout(() => {
          void checkPack(dir, { offline: true }).then((report) => out(formatReport(report)))
        }, 300)
      })
      await new Promise(() => {})
    }
    out(USAGE)
    return 2
  } catch (error) {
    out(error instanceof PackError ? error.message : `出错：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href)
  process.exitCode = await main(process.argv.slice(2))
