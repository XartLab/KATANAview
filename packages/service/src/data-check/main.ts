// SPDX-License-Identifier: AGPL-3.0-only
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exitCodeOf, renderTable, type Report } from './report.ts'
import { parseSamples } from './samples.ts'
import { runDataCheck } from './run.ts'
import { isHandle, sourcesFromEnv, type SourceSlot } from './sources.ts'

// 数据体检命令（决策记录 0046，`pnpm data:check`）。只读：不改仓库、不改配置；
// 终端里打一张表，另存一份 JSON（默认当前目录的 data-check-report.json）。退出码：有失败为 1，其余为 0（连不上的源是「未核对」，不算失败；--strict 把未核对也算失败）。

const USAGE = `用法：pnpm data:check [选项]
  --samples <文件>   样本清单（默认 packages/service/src/data-check/samples.json）
  --warehouse <目录> 本地仓库目录（<数据目录>/warehouse）；给了才做仓库体检与跨源对比。不给时用环境变量 KATANA_DATA_DIR 下的 warehouse/（有的话）
  --only <源,源>     只体检这几个源（binance、okx、ashare）
  --json <文件>      JSON 报告存哪（默认 ./data-check-report.json）
  --strict           未核对也算失败（CI 里要求必须真连上时用）
  环境变量 KATANA_BINANCE、KATANA_OKX、KATANA_ASHARE：real / off / 假上游地址的 JSON，写法见 docs/contributing/data-check.md`

export type MainDeps = {
  now?: () => number
  /** 测试里直接给造好的源；不给就按环境变量造。 */
  sources?: Readonly<Record<string, SourceSlot>>
  out?: (text: string) => void
  readFile?: (path: string) => Promise<string>
  writeFile?: (path: string, text: string) => Promise<void>
}

type Args = { samples?: string; warehouse?: string; only?: string[]; json?: string; strict: boolean; help: boolean }

export function parseArgs(argv: readonly string[]): Args {
  const args: Args = { strict: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined) throw new Error(`${flag} 后面要跟一个值`)
      return next
    }
    if (flag === '--samples') args.samples = value()
    else if (flag === '--warehouse') args.warehouse = value()
    else if (flag === '--only') args.only = value().split(',').filter(Boolean)
    else if (flag === '--json') args.json = value()
    else if (flag === '--strict') args.strict = true
    else if (flag === '--help' || flag === '-h') args.help = true
    else throw new Error(`不认识的选项 ${flag}`)
  }
  return args
}

const DEFAULT_SAMPLES = fileURLToPath(new URL('./samples.json', import.meta.url))

/** 跑一遍，返回退出码与报告。 */
export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  deps: MainDeps = {},
): Promise<{ code: number; report?: Report }> {
  const out = deps.out ?? ((text: string) => process.stdout.write(`${text}\n`))
  let args: Args
  try {
    args = parseArgs(argv)
  } catch (error) {
    out(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
    return { code: 2 }
  }
  if (args.help) {
    out(USAGE)
    return { code: 0 }
  }
  const read = deps.readFile ?? ((path: string) => readFile(path, 'utf8'))
  const write = deps.writeFile ?? ((path: string, text: string) => writeFile(path, text))
  let samples
  try {
    samples = parseSamples(await read(resolve(args.samples ?? DEFAULT_SAMPLES)))
  } catch (error) {
    out(`${error instanceof Error ? error.message : String(error)}`)
    return { code: 2 }
  }
  const now = deps.now ?? (() => Date.now())
  const sources = deps.sources ?? sourcesFromEnv(env, now)
  const warehouseDir = args.warehouse ?? (env.KATANA_DATA_DIR ? join(env.KATANA_DATA_DIR, 'warehouse') : undefined)
  try {
    const report = await runDataCheck({
      samples,
      sources,
      now,
      ...(warehouseDir ? { warehouseDir: resolve(warehouseDir) } : {}),
      ...(args.only ? { only: args.only } : {}),
    })
    out(renderTable(report))
    const jsonPath = resolve(args.json ?? 'data-check-report.json')
    await write(jsonPath, `${JSON.stringify(report, null, 2)}\n`)
    out(`JSON 报告：${jsonPath}`)
    return { code: exitCodeOf(report, args.strict), report }
  } finally {
    if (!deps.sources) for (const slot of Object.values(sources)) if (isHandle(slot)) await slot.close()
  }
}
