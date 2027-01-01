// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { laneClient, type Endpoint, type Lane } from './lanes'
import { PAGE_ORIGIN } from './local-service-support'

export type { Endpoint, Lane }

// 行情经本机服务的浏览器测试（e2e/service-feed.spec.ts）用的东西：起真的服务进程（开发 / 测试入口，带测试车道的控制接口）、
// 建车道、拨车道的时间、把服务的地址交给页面。服务的交接文件用自己的路径（本机服务的另一组用例用开发服务器插件读的那个，不能共用）。

const PORT = PAGE_ORIGIN.split(':').at(-1)

export type TestService = {
  handoff: Handoff
  handoffFile: string
  /** 建一条车道：自己的 token、手动拨的时钟（now 是这条车道上的「现在」）。 */
  lane(now: number): Promise<Lane>
  /** 拨车道的时钟（等这条车道上的出站帧都写出去才回）。 */
  setTime(lane: Lane, now: number): Promise<void>
  /** 服务的主身份（用墙钟）。 */
  main(): Endpoint
  stop(signal: NodeJS.Signals): Promise<void>
}

/** 起服务进程（允许的页面来源是测试页的来源），等它写好交接文件。extraEnv 追加或覆盖环境变量。 */
export async function startService(extraEnv: Record<string, string> = {}): Promise<TestService> {
  return startServiceFor(PAGE_ORIGIN, extraEnv)
}

/**
 * 同上，允许的页面来源由调用方给。整个应用组的 spec（打开整个应用、不用面板测试台）用它，函数体里不出现测试台的来源，
 * 免得被 scripts/e2e-groups.test.ts 算成用了面板测试台（#1651）。
 */
export async function startServiceFor(origins: string, extraEnv: Record<string, string> = {}): Promise<TestService> {
  const admin = randomBytes(24).toString('hex')
  const ownDir = extraEnv.KATANA_SERVICE_HANDOFF ? null : await mkdtemp(join(tmpdir(), `katana-e2e-feed-${PORT}-`))
  const handoffFile = extraEnv.KATANA_SERVICE_HANDOFF ?? join(ownDir!, 'service.json')
  const cleanup = () => (ownDir ? rm(ownDir, { recursive: true, force: true }) : rm(handoffFile, { force: true }))
  const spawned: ChildProcess = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: origins,
        KATANA_TEST_ADMIN_TOKEN: admin,
        // 币安不连外网：默认不装配（#325）；要测币安的用例自己给指向本机假交易所的配置。
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
        KATANA_MACRO: 'off',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  try {
    let stdout = ''
    await new Promise<void>((resolve, reject) => {
      spawned.stdout!.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8')
        if (stdout.includes('地址与 token 写在')) resolve()
      })
      spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
    })
    const handoff = await readHandoff(handoffFile)
    if (!handoff) throw new Error('服务没写交接文件')
    const lanes = laneClient(handoff.url, admin)
    return {
      handoff,
      handoffFile,
      lane: (now) => lanes.create(now),
      setTime: (lane, now) => lanes.setTime(lane, now),
      main: () => ({ url: handoff.url, token: handoff.token }),
      async stop(signal) {
        if (spawned.exitCode === null) {
          const exited = new Promise((resolve) => spawned.once('exit', resolve))
          spawned.kill(signal)
          await exited
        }
        await cleanup()
      },
    }
  } catch (error) {
    if (spawned.exitCode === null) spawned.kill('SIGKILL')
    await cleanup()
    throw error
  }
}

export type PanelRequest = {
  kind: string
  symbol?: string
  settings?: Record<string, unknown>
  /** 图层（指标）：JSON，不给就没有。 */
  layers?: readonly Record<string, unknown>[]
  /** 画图 Worker 里的画家（成交带这类）：画家跑在真的 Worker 里，自己连服务。 */
  paintWorker?: boolean
  /** 已连接的数据源（默认 service:sim）。 */
  connections?: readonly string[]
  peer?: { kind?: string; symbol?: string | null; settings?: Record<string, unknown> }
  /** 在主体上面画面板的工具条（回放按钮在上面；工具条要宽一点才放得下，给 width）。 */
  toolbar?: boolean
  /** 面板请求打开品种搜索时真的挂出品种搜索对话框（测试台的 search=on）。 */
  search?: boolean
  /** 面板大小，默认 560 × 320。 */
  width?: number
  height?: number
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
    width: String(request.width ?? 560),
    height: String(request.height ?? 320),
  })
  params.set('symbol', request.symbol ?? 'SIM1USDT-PERP.SIM')
  if (request.layers) params.set('layers', JSON.stringify(request.layers))
  if (request.connections) params.set('connections', JSON.stringify(request.connections))
  if (request.paintWorker) params.set('paint', 'worker')
  if (request.peer) params.set('peer', JSON.stringify(request.peer))
  if (request.toolbar) params.set('toolbar', 'on')
  if (request.search) params.set('search', 'on')
  await page.goto(`/panel.html?${params}`)
  await page.waitForFunction(() => window.panelHarness !== undefined)
}
