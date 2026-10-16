import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 行情经本机服务的浏览器测试（e2e/service-feed.spec.ts）用的东西：起真的服务进程（开发 / 测试入口，带测试车道的控制接口）、
// 建车道、拨车道的时间、把服务的地址交给页面。服务的交接文件用自己的路径（本机服务的另一组用例用开发服务器插件读的那个，不能共用）。

const PORT = PAGE_ORIGIN.split(':').at(-1)
const HANDOFF = join(tmpdir(), `katana-e2e-feed-${PORT}`, 'service.json')

export type Endpoint = { url: string; token: string }
export type Lane = { lane: string; token: string; endpoint: Endpoint }

export type TestService = {
  handoff: Handoff
  /** 建一条车道：自己的 token、手动拨的时钟（now 是这条车道上的「现在」）。 */
  lane(now: number): Promise<Lane>
  /** 拨车道的时钟（等这条车道上的出站帧都写出去才回）。 */
  setTime(lane: Lane, now: number): Promise<void>
  /** 服务的主身份（用墙钟）。 */
  main(): Endpoint
  stop(signal: NodeJS.Signals): Promise<void>
}

/** 起服务进程（允许的页面来源是测试页的来源），等它写好交接文件。 */
export async function startService(): Promise<TestService> {
  const admin = randomBytes(24).toString('hex')
  const spawned: ChildProcess = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: HANDOFF,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_TEST_ADMIN_TOKEN: admin,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(HANDOFF)
  if (!handoff) throw new Error('服务没写交接文件')
  const control = async (path: string, init: RequestInit = {}) => {
    const reply = await fetch(`${handoff.url}/__test/lanes${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    })
    if (!reply.ok) throw new Error(`车道的控制接口回了 ${reply.status}`)
    return (await reply.json()) as Record<string, unknown>
  }
  return {
    handoff,
    async lane(now) {
      const made = await control('', { method: 'POST', body: JSON.stringify({ now }) })
      const token = String(made.token)
      return { lane: String(made.lane), token, endpoint: { url: handoff.url, token } }
    },
    async setTime(lane, now) {
      await control(`/${lane.lane}/clock`, { method: 'POST', body: JSON.stringify({ now }) })
    },
    main: () => ({ url: handoff.url, token: handoff.token }),
    async stop(signal) {
      if (spawned.exitCode !== null) return
      const exited = new Promise((resolve) => spawned.once('exit', resolve))
      spawned.kill(signal)
      await exited
      await rm(HANDOFF, { force: true })
    },
  }
}

export type PanelRequest = {
  kind: string
  symbol?: string
  settings?: Record<string, unknown>
  /** 画图 Worker 里的画家（成交带这类）：画家跑在真的 Worker 里，自己连服务。 */
  paintWorker?: boolean
  peer?: { kind?: string; symbol?: string | null; settings?: Record<string, unknown> }
}

/**
 * 打开经本机服务的测试台。服务的地址由 endpoint() 现问（页面里的找服务经 window.katanaDiscover 来问），
 * 返回 null 是「找不到服务」；换服务（重启）就让它返回新的。不装假时钟：Worker 里的时间假时钟管不到，经服务的行情用真时间。
 */
export async function openViaService(page: Page, endpoint: () => Endpoint | null, request: PanelRequest) {
  await page.exposeFunction('katanaDiscover', () => endpoint())
  const params = new URLSearchParams({
    kind: request.kind,
    connect: 'service',
    settings: JSON.stringify(request.settings ?? {}),
    width: '560',
    height: '320',
  })
  params.set('symbol', request.symbol ?? 'SIM1USDT.P@sim')
  if (request.paintWorker) params.set('paint', 'worker')
  if (request.peer) params.set('peer', JSON.stringify(request.peer))
  await page.goto(`/panel.html?${params}`)
  await page.waitForFunction(() => window.panelHarness !== undefined)
}
