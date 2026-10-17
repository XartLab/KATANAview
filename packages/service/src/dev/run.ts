// 开发 / 测试入口的本体（standalone.ts 登记完解析钩子后载入它）：装配模拟市场作为数据源、可选的测试车道，其余同 standalone.ts 的说明。
// 独立起本机服务（开发用，`pnpm dev:service`）：Node 直接跑，不用外壳。开发服务器（pnpm dev）经交接文件拿到地址与 token
// （handoff.ts），页面再向同源的 /__katana/service 要。桌面外壳不走这里，走 child.ts。
//
// 允许的页面来源：默认开发服务器的 http://localhost:5173 与 http://127.0.0.1:5173；开发服务器换了端口，
// 用 KATANA_SERVICE_ORIGINS（逗号分隔）或 --origin <来源> 告诉服务，不然浏览器的请求会被拒。
// token 只写进交接文件，不打印。

import { readFile } from 'node:fs/promises'
import { generateToken } from '../access.ts'
import { handoffPath, removeHandoff, writeHandoff } from '../handoff.ts'
import { binanceAdapter, type BinanceEndpoints, type BinanceTuning } from '../exchanges/binance/index.ts'
import { createService } from '../server.ts'
import { createMainHub, createScope, systemClock, type SourceAdapter } from '../sources.ts'
import { createLanes } from './lanes.ts'
import { simAdapter } from './sim-source.ts'

const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173']

function originsFromArguments(argv: readonly string[], env: NodeJS.ProcessEnv): string[] {
  const given: string[] = []
  for (let index = 0; index < argv.length; index++)
    if (argv[index] === '--origin' && argv[index + 1]) given.push(argv[++index])
  if (given.length > 0) return given
  const fromEnv = env.KATANA_SERVICE_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
  return fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_ORIGINS
}

/**
 * 开发 / 测试入口里的币安：默认和正式入口一样连真币安（pnpm dev:all 在自己电脑上就能看到真行情）。
 * KATANA_BINANCE=off 不装配（浏览器测试的共用服务用它，不碰外网）；设成 JSON {endpoints, tuning?} 则连这些地址（浏览器测试指向本机的假币安，
 * 假币安在 dev/fake-binance.ts，只在测试进程里起）。
 */
function binanceFromEnv(env: NodeJS.ProcessEnv): SourceAdapter | null {
  const value = env.KATANA_BINANCE?.trim()
  if (value === 'off') return null
  if (!value || value === 'real') return binanceAdapter()
  const given = JSON.parse(value) as { endpoints: BinanceEndpoints; tuning?: BinanceTuning }
  return binanceAdapter({ endpoints: given.endpoints, tuning: given.tuning })
}

async function packageVersion(): Promise<string> {
  const text = await readFile(new URL('../../package.json', import.meta.url), 'utf8')
  return (JSON.parse(text) as { version: string }).version
}

/** 固定端口（浏览器测试的 webServer 要事先知道地址）：--port 或 KATANA_SERVICE_PORT；不给由系统挑。正式入口没有这个口子。 */
function portFromArguments(argv: readonly string[], env: NodeJS.ProcessEnv): number {
  const index = argv.indexOf('--port')
  const given = index >= 0 ? argv[index + 1] : env.KATANA_SERVICE_PORT
  if (given === undefined || given === '') return 0
  const port = Number(given)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`端口不对：${given}`)
  return port
}

async function main() {
  const token = generateToken()
  const allowedOrigins = originsFromArguments(process.argv.slice(2), process.env)
  // 开发 / 测试入口才装配模拟市场；设了 KATANA_TEST_ADMIN_TOKEN 才开测试车道的控制接口。
  const adapters = [simAdapter(), ...[binanceFromEnv(process.env)].filter((adapter) => adapter !== null)]
  const adminToken = process.env.KATANA_TEST_ADMIN_TOKEN
  const lanes = adminToken ? createLanes({ adapters, main: createScope(adapters, systemClock), adminToken }) : null
  const service = createService({
    token,
    allowedOrigins,
    version: await packageVersion(),
    hub: lanes ?? createMainHub(adapters),
    dev: lanes ?? undefined,
  })
  const port = await service.listen(portFromArguments(process.argv.slice(2), process.env))
  const path = handoffPath()
  await writeHandoff(path, { url: `http://127.0.0.1:${port}`, token, pid: process.pid })
  // 先登记收尾，再打印「已启动」：外面（测试、脚本）见到最后一行就可能马上发 SIGTERM。
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    await service.close()
    await removeHandoff(path, token)
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())

  console.log(`KATANA 本机服务已启动：http://127.0.0.1:${port}`)
  console.log(`允许的页面来源：${allowedOrigins.join('、')}`)
  console.log(`数据源：${adapters.map((adapter) => adapter.info().name).join('、')}（只有开发入口装配）`)
  if (lanes) console.log('测试车道的控制接口已开（/__test/，要管理 token）')
  console.log(`地址与 token 写在 ${path}（只有当前用户读得了，这里不打印 token）`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
