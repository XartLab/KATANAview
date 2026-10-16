// 独立起本机服务（开发用，`pnpm dev:service`）：Node 直接跑，不用外壳。开发服务器（pnpm dev）经交接文件拿到地址与 token
// （handoff.ts），页面再向同源的 /__katana/service 要。桌面外壳不走这里，走 child.ts。
//
// 允许的页面来源：默认开发服务器的 http://localhost:5173 与 http://127.0.0.1:5173；开发服务器换了端口，
// 用 KATANA_SERVICE_ORIGINS（逗号分隔）或 --origin <来源> 告诉服务，不然浏览器的请求会被拒。
// token 只写进交接文件，不打印。

import { readFile } from 'node:fs/promises'
import { generateToken } from './access.ts'
import { handoffPath, removeHandoff, writeHandoff } from './handoff.ts'
import { createService } from './server.ts'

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

async function packageVersion(): Promise<string> {
  const text = await readFile(new URL('../package.json', import.meta.url), 'utf8')
  return (JSON.parse(text) as { version: string }).version
}

async function main() {
  const token = generateToken()
  const allowedOrigins = originsFromArguments(process.argv.slice(2), process.env)
  const service = createService({ token, allowedOrigins, version: await packageVersion() })
  const port = await service.listen()
  const path = handoffPath()
  await writeHandoff(path, { url: `http://127.0.0.1:${port}`, token, pid: process.pid })
  console.log(`KATANA 本机服务已启动：http://127.0.0.1:${port}`)
  console.log(`允许的页面来源：${allowedOrigins.join('、')}`)
  console.log(`地址与 token 写在 ${path}（只有当前用户读得了，这里不打印 token）`)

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
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
