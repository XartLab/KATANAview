// SPDX-License-Identifier: AGPL-3.0-only
// walk 与 look 共用：在 launch --lane 起好的车道上，开一个真实浏览器会话——新建一条车道（时间固定在 at）、把车道地址交给页面、进工作台、连模拟行情、按需打开某份看板模板。
// 页面连车道要靠 addInitScript 交地址（整个应用没有别的路径，e2e/journeys/app.ts 同样的做法），所以这里用 Playwright 起浏览器，agent-browser 的普通浏览器连不上（#2206 第一轮走查踩到的坑）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { httpStatus, pidAlive, readState, ROOT } from './common.mjs'

export const VIEWPORT = { width: 1600, height: 900 }
/** 任务卡与 look 不写 at 时用的时刻：2026-09-30 周三 15:30 北京时间，A 股交易日刚收盘（真实时钟碰上周末时模拟数据是空的，#2206 第一轮）。 */
export const DEFAULT_AT = '2026-09-30T15:30:00+08:00'

/** launch --lane 起的车道状态；没起、进程不在、不应答都返回说明。 */
export async function laneState() {
  const state = readState()
  if (!state || state.mode !== 'lane' || !state.processes.every((proc) => pidAlive(proc.pid)))
    return { error: '没有在跑的测试车道：先 pnpm verify launch --lane' }
  if ((await httpStatus(`${state.urls.app}/`)) !== 200 || (await httpStatus(`${state.urls.service}/health`)) === 0)
    return {
      error: `车道的进程在，但 ${state.urls.app} 或 ${state.urls.service} 不应答：pnpm verify cleanup 再 launch --lane`,
    }
  return { state }
}

/**
 * 在车道服务上新建一条车道，时钟固定在 at（毫秒）。walk / look / launch --at 共用这一份：
 * handoff 给了交接文件路径就把它的 token 换成这条车道的——普通浏览器向同源的 /__katana/service 要到的就是这条（launch --at 用）；
 * 不给就只建车道，由调用方经 addInitScript 把 endpoint 交给页面（walk / look 用）。返回 { lane, remove }。
 * @param {{ serviceUrl: string, adminToken: string, at: number, handoff?: string | null }} options
 */
export async function createLane({ serviceUrl, adminToken, at, handoff = null }) {
  const { laneClient } = await import('../../e2e/lanes.ts')
  const client = laneClient(serviceUrl, adminToken)
  const lane = await client.create(at)
  if (handoff) {
    const handoffs = await import('../../packages/service/src/handoff.ts')
    const current = await handoffs.readHandoff(handoff)
    if (!current) throw new Error(`读不到车道服务的交接文件 ${handoff}`)
    await handoffs.writeHandoff(handoff, { ...current, token: lane.token })
  }
  return { lane, remove: () => client.remove(lane) }
}

/** 看板 id → 模板菜单里的名字。读 src/analysis/board.ts 的 builtIn(id, 分组, () => t`名字`, …) 调用，不另抄一份名单。 */
/** @returns {Record<string, string>} */
export function boardNames(source = readFileSync(join(ROOT, 'src', 'analysis', 'board.ts'), 'utf8')) {
  const names = {}
  for (const match of source.matchAll(/builtIn\(\s*'([\w-]+)',\s*'\w+',\s*\(\) => t`([^`]+)`/g))
    names[match[1]] = match[2]
  return names
}

/**
 * 开会话。options：at（ISO 时刻）、board（看板 id，null 不开看板）、fresh（true 停在开屏页，不进工作台、不连行情：新用户第一眼）。
 * 返回 { page, lane, boardName, close }；close 关浏览器并删车道。
 * @param {{ at?: string, board?: string | null, fresh?: boolean }} options
 */
export async function openLaneSession({ at = DEFAULT_AT, board = null, fresh = false }) {
  const { state, error } = await laneState()
  if (error) throw new Error(error)
  const time = Date.parse(at)
  if (Number.isNaN(time)) throw new Error(`时刻「${at}」读不懂：写成 2026-09-30T15:30:00+08:00 这样`)
  /** @type {string | null} */
  let boardName = null
  if (board && !fresh) {
    boardName = boardNames()[board]
    if (!boardName) throw new Error(`没有 id 为「${board}」的内置看板（src/analysis/board.ts 的 builtIn 里找）`)
  }
  const { lane, remove } = await createLane({ serviceUrl: state.urls.service, adminToken: state.token, at: time })
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch()
  const close = async () => {
    await browser.close().catch(() => {})
    await remove().catch(() => {})
  }
  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      locale: 'zh-CN',
      timezoneId: 'UTC',
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(time)
    await page.goto(`${state.urls.app}/`)
    if (!fresh) {
      await page.getByRole('button', { name: /进入工作台/ }).click()
      await page.getByRole('button', { name: '连接模拟行情' }).click()
      await page.getByRole('button', { name: /个连接/ }).waitFor({ timeout: 20_000 })
      if (boardName) {
        await page.getByRole('button', { name: '新建' }).click()
        await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
        await page
          .getByRole('menu', { name: '从模板新建' })
          .getByRole('menuitem', { name: boardName, exact: true })
          .click()
        await page.locator('.kc-board').waitFor({ timeout: 20_000 })
      }
    }
    return { page, lane, boardName, close }
  } catch (error) {
    await close()
    throw error
  }
}

/** 等看板上的表有行并稳住（连续两次读数一样）；最多等 timeoutMs。返回稳住时的行数。 */
export async function settleBoard(page, timeoutMs = 15_000) {
  const started = Date.now()
  let last = -1
  let same = 0
  while (Date.now() - started < timeoutMs) {
    const rows = await page.locator('.kc-board [data-row]').count()
    same = rows === last && rows > 0 ? same + 1 : 0
    if (same >= 2) return rows
    last = rows
    await page.waitForTimeout(500)
  }
  return Math.max(last, 0)
}
