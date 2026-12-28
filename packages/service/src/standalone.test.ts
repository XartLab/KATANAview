// SPDX-License-Identifier: AGPL-3.0-only
// 起真的服务进程（node 直接跑 standalone.ts，不是进程内），从外面打请求：这是「没有 token、Host 不对、Origin 不对的请求被拒」
// 的进程级测试（issue #323 的验收）。CI 里跑，不依赖 Electron。

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { readHandoff, type Handoff } from './handoff.ts'
import { goodHeaders, requestShutdown, send } from './test-support.ts'

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), 'standalone.ts')
const ORIGIN = 'http://localhost:5340'
const posix = process.platform !== 'win32'

let root = ''
let handoffFile = ''
let child: ChildProcess | null = null
let output = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-service-process-'))
  handoffFile = join(root, 'run', 'service.json')
  output = ''
})
afterEach(async () => {
  child?.kill('SIGKILL')
  child = null
  await rm(root, { recursive: true, force: true })
})

/** 起服务进程，等它说「已启动」，读交接文件。 */
async function startProcess(extraEnv: Record<string, string> = {}): Promise<{ port: number; handoff: Handoff }> {
  // 每次起进程都从空的输出开始：上一个进程已经打过「地址与 token 写在」，不清空的话这次会立刻返回，读不到这次的输出。
  output = ''
  const spawned = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', ENTRY], {
    // KATANA_BINANCE=off：测试不装配币安连接器（它默认连真币安，只在有订阅时才连，这里用不到）。
    env: {
      ...process.env,
      KATANA_SERVICE_HANDOFF: handoffFile,
      KATANA_SERVICE_ORIGINS: ORIGIN,
      KATANA_BINANCE: 'off',
      KATANA_ASHARE: 'off',
      KATANA_ALPACA: 'off',
      KATANA_MACRO: 'off',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  child = spawned
  const started = new Promise<void>((resolve, reject) => {
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.includes('地址与 token 写在')) resolve()
    }
    spawned.stdout!.on('data', collect)
    spawned.stderr!.on('data', collect)
    spawned.once('exit', (code) => reject(new Error(`服务进程提前退出（${code}）：${output}`)))
  })
  await started
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('没有交接文件')
  return { port: Number(new URL(handoff.url).port), handoff }
}

const exited = (process: ChildProcess) =>
  new Promise<number | null>((resolve) =>
    process.exitCode !== null ? resolve(process.exitCode) : process.once('exit', resolve),
  )

// 每条要起一到两个真的 node 进程（空闲机器上约 1.2 秒一个，机器忙时翻几倍），默认 5 秒不够；
// 起进程已经是等「已启动」输出就走，没有干等，所以只放宽超时，不改断言（#1403）。
describe('独立起的本机服务进程', { timeout: 120_000 }, () => {
  it('交接文件里的地址与 token 能过健康检查', async () => {
    const { port, handoff } = await startProcess()
    expect(handoff.url).toBe(`http://127.0.0.1:${port}`)
    expect(handoff.pid).toBe(child?.pid)
    const reply = await send({ port, headers: goodHeaders(port, ORIGIN, handoff.token) })
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({ ok: true, service: 'katana-service' })
  })

  it('没有 token、Host 不对、Origin 不对的请求都被拒', async () => {
    const { port, handoff } = await startProcess()
    const good = goodHeaders(port, ORIGIN, handoff.token)
    const without = (name: string) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== name))
    expect((await send({ port, headers: without('authorization') })).status).toBe(401)
    expect((await send({ port, headers: { ...good, authorization: 'Bearer wrong' } })).status).toBe(401)
    expect(
      (await send({ port, path: `/health?token=${handoff.token}`, headers: without('authorization') })).status,
    ).toBe(401)
    expect((await send({ port, headers: { ...good, host: `localhost:${port}` } })).status).toBe(403)
    expect((await send({ port, headers: { ...good, host: 'evil.example' } })).status).toBe(403)
    expect((await send({ port, headers: { ...good, origin: 'http://evil.example' } })).status).toBe(403)
    expect((await send({ port, headers: without('origin') })).status).toBe(403)
  })

  it('每次启动端口和 token 都不同；token 不出现在输出里', async () => {
    const first = await startProcess()
    const firstOutput = output
    requestShutdown(child!)
    await exited(child!)
    const second = await startProcess()
    expect(second.handoff.token).not.toBe(first.handoff.token)
    expect(firstOutput).not.toContain(first.handoff.token)
    expect(output).not.toContain(second.handoff.token)
  })

  it('默认有模拟行情、BIT 证券和公开参考目录；KATANA_OKX=fake 多装一个连本地假 OKX 的 OKX 数据源（#404）', async () => {
    await startProcess()
    const catalogs = '美股（BIT 证券）、Nasdaq Trader、HKEX、ECB、US Treasury、ChinaBond、US FiscalData、CFETS'
    expect(output).toContain(`数据源：模拟行情、${catalogs}\n`)
    requestShutdown(child!)
    await exited(child!)
    await startProcess({ KATANA_OKX: 'fake' })
    expect(output).toContain(`数据源：模拟行情、OKX、${catalogs}（OKX 是本地假服务）`)
  })

  it('KATANA_OKX 写错了直接退出，不悄悄不装', async () => {
    await expect(startProcess({ KATANA_OKX: 'yes' })).rejects.toThrow(/KATANA_OKX 只认 live 或 fake/)
  })

  it.runIf(posix)('交接文件只有当前用户读写', async () => {
    await startProcess()
    expect((await stat(handoffFile)).mode & 0o777).toBe(0o600)
    expect((await stat(join(root, 'run'))).mode & 0o777).toBe(0o700)
  })

  it('正常关闭（POSIX SIGTERM／Windows shutdown IPC）：关掉监听、删掉交接文件、以 0 退出', async () => {
    const { port, handoff } = await startProcess()
    const running = child!
    requestShutdown(running)
    expect(await exited(running)).toBe(0)
    expect(await readHandoff(handoffFile)).toBeNull()
    await expect(send({ port, headers: goodHeaders(port, ORIGIN, handoff.token) })).rejects.toThrow()
  })

  it('私有 IPC shutdown 在所有平台都执行完整收尾', async () => {
    const { port, handoff } = await startProcess()
    const running = child!
    running.send({ type: 'shutdown' })
    expect(await exited(running)).toBe(0)
    expect(await readHandoff(handoffFile)).toBeNull()
    await expect(send({ port, headers: goodHeaders(port, ORIGIN, handoff.token) })).rejects.toThrow()
  })

  it('被强杀：不再应答（交接文件留着，界面会因此显示断开）', async () => {
    const { port, handoff } = await startProcess()
    const running = child!
    running.kill('SIGKILL')
    await exited(running)
    await expect(send({ port, headers: goodHeaders(port, ORIGIN, handoff.token) })).rejects.toThrow()
    expect(await readHandoff(handoffFile)).toEqual(handoff)
  })
})
