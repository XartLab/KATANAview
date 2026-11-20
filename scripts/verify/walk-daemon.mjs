// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify walk 的后台进程：握着一个真实浏览器会话，在本机一个随机端口上收「动作」，每个动作做完截图、追加进 manifest。
// 为什么要它：每次 Bash 调用不保留 shell 状态，走查要跨几十次调用接着走（第一轮走查的 Agent 为此各自写了包装，#2206）。
// 它只认 walk-core.mjs 的动作白名单（同一个解析函数）：没有选择器、eval、DOM 读取的入口，走查的 Agent 想作弊也没有路。
// 由 walk.mjs 的 start 起：node walk-daemon.mjs <证据包目录>；包里的 walk.json 给卡与参数，起好写 session.json（端口、token）。
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openLaneSession, settleBoard, VIEWPORT } from './lane-session.mjs'
import { FREE_ACTIONS, overBudget, parseWalkAction, WalkRefusal } from './walk-core.mjs'

/** 没人理它这么久，就当走查者放弃：自动判失败并收拾。真实使用里一次动作之间不会隔这么久；写这个数只为不留孤儿进程（30 分钟是占位，待定）。 */
const IDLE_MS = 30 * 60_000
/** 动作做完等界面落定的时间：点击后的动效与重绘；350 毫秒是占位，待实测。 */
const SETTLE_MS = 350

const pack = process.argv[2]
const config = JSON.parse(readFileSync(join(pack, 'walk.json'), 'utf8'))
const { card, fresh } = config
const manifestPath = join(pack, 'manifest.json')
const startedAt = Date.now()

const manifest = {
  kind: 'walk',
  journey: `walk-${card.id}`,
  card: {
    id: card.id,
    goal: card.goal,
    success: card.success,
    budget: card.budget,
    at: card.at,
    board: card.board,
    features: card.features,
  },
  commit: config.commit,
  dirty: config.dirty,
  fresh,
  startedAt: new Date(startedAt).toISOString(),
  status: 'running',
  result: null,
  sus: null,
  actionsUsed: 0,
  durationMs: 0,
  steps: [],
  console: { pageErrors: [], consoleErrors: [], network: [] },
}
const save = () => {
  manifest.durationMs = Date.now() - startedAt
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
}

const session = await openLaneSession({ at: card.at, board: card.board, fresh }).catch((error) => {
  console.error(`开会话失败：${error.message}`)
  process.exit(1)
})
const { page } = session
page.on('pageerror', (error) => manifest.console.pageErrors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') manifest.console.consoleErrors.push(message.text())
})
page.on('response', (response) => {
  if (response.status() >= 400) manifest.console.network.push({ status: response.status(), url: response.url() })
})
if (card.board && !fresh) await settleBoard(page)

let mouse = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 }
let thoughts = []
let finished = false

const name = (n, action) => `${String(n).padStart(2, '0')}-${action}.png`
async function record(action, args, run) {
  const n = manifest.steps.length + 1
  const began = Date.now()
  const detail = (await run()) ?? {}
  await page.waitForTimeout(action === 'wait' ? 0 : SETTLE_MS)
  const screenshot = name(n, action)
  await page.screenshot({ path: join(pack, screenshot) })
  const entry = {
    n,
    action,
    args,
    x: detail.x ?? null,
    y: detail.y ?? null,
    thought: thoughts.join('；') || null,
    ms: Date.now() - began,
    atMs: began - startedAt,
    screenshot,
  }
  thoughts = []
  manifest.steps.push(entry)
  if (!FREE_ACTIONS.has(action)) manifest.actionsUsed += 1
  save()
  return entry
}

async function finish(success, reason) {
  finished = true
  const entry = await record('done', { success, reason }, async () => {})
  manifest.status = 'done'
  manifest.result = { success, reason }
  save()
  return entry
}

async function act(words) {
  const { action, args } = parseWalkAction(words)
  if (action === 'start') throw new WalkRefusal('走查已经开始了')
  if (action === 'sus') throw new WalkRefusal('SUS 要在 done 之后填：pnpm verify walk <卡> sus …')
  if (action === 'note') {
    thoughts.push(args.text)
    manifest.steps.push({
      n: manifest.steps.length + 1,
      action: 'note',
      args,
      x: null,
      y: null,
      thought: args.text,
      ms: 0,
      atMs: Date.now() - startedAt,
      screenshot: null,
    })
    save()
    return { ok: true, note: args.text }
  }
  if (action === 'done') {
    const entry = await finish(args.success, args.reason)
    return { ok: true, ended: true, entry }
  }
  const over = FREE_ACTIONS.has(action)
    ? null
    : overBudget(card, { actions: manifest.actionsUsed, elapsedMs: Date.now() - startedAt })
  if (over) {
    const entry = await finish(false, over)
    return { ok: true, ended: true, auto: true, entry, message: `${over}，已自动判失败` }
  }
  const entry = await record(action, args, async () => {
    switch (action) {
      case 'click':
        mouse = { x: args.x, y: args.y }
        await page.mouse.click(args.x, args.y)
        return { x: args.x, y: args.y }
      case 'type':
        await page.keyboard.type(args.text)
        return {}
      case 'press':
        await page.keyboard.press(args.key)
        return {}
      case 'scroll': {
        const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[args.direction]
        await page.mouse.move(mouse.x, mouse.y)
        await page.mouse.wheel(dx * args.amount, dy * args.amount)
        return { x: mouse.x, y: mouse.y }
      }
      case 'wait':
        await page.waitForTimeout(args.ms)
        return {}
      default:
        return {}
    }
  })
  return {
    ok: true,
    entry,
    actionsUsed: manifest.actionsUsed,
    budget: card.budget,
    elapsedMs: Date.now() - startedAt,
  }
}

const token = randomBytes(24).toString('hex')
let queue = Promise.resolve()
let idle
const armIdle = () => {
  clearTimeout(idle)
  idle = setTimeout(async () => {
    if (!finished) await finish(false, '走查者放弃：长时间没有动作').catch(() => {})
    await shutdown()
  }, IDLE_MS)
}
async function shutdown() {
  clearTimeout(idle)
  rmSync(join(pack, 'session.json'), { force: true })
  await session.close()
  server.close()
  process.exit(0)
}

process.on('SIGTERM', () => {
  // cleanup 或手动关：没 done 的走查标成中断，证据留着。
  if (!finished) {
    manifest.status = 'aborted'
    save()
  }
  void shutdown()
})

const server = createServer((request, response) => {
  const reply = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(body))
  }
  if (request.headers.authorization !== `Bearer ${token}` || request.method !== 'POST')
    return reply(403, { ok: false, message: '不认' })
  let raw = ''
  request.on('data', (chunk) => (raw += chunk))
  request.on('end', () => {
    queue = queue.then(async () => {
      armIdle()
      try {
        const { words } = JSON.parse(raw)
        const result = await act(words)
        reply(200, result)
        if (result.ended) setTimeout(shutdown, 200)
      } catch (error) {
        reply(error instanceof WalkRefusal ? 400 : 500, { ok: false, message: error.message })
      }
    })
  })
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
armIdle()

// 第一张图：用户一进来看到的样子。
await record('start', { fresh }, async () => {})
writeFileSync(
  join(pack, 'session.json'),
  `${JSON.stringify({ pid: process.pid, port: server.address().port, token })}\n`,
  { mode: 0o600 },
)
