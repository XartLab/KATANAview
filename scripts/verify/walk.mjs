// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify walk <任务卡> start [--fresh] | shot | click <x> <y> | type <文字> | press <键> | scroll <方向> [量] | wait <毫秒> | note <想法> | done <成功|失败> <原因> | sus <十个分>
// 用户走查的受限驱动（#2207，#2206 第 2 层）：走查的 Agent 只看屏幕、点坐标、打字、按键，拿不到选择器、eval、DOM，没法「作弊」去读页面。
// 每个动作自动截图、追加进证据包 .verify/<短提交>-walk-<卡>/manifest.json（序号、动作、坐标、想法、耗时、截图名）。
// 浏览器会话在后台进程里（walk-daemon.mjs），跨多次 Bash 调用接着走；超卡里的步数或分钟，下一个动作自动判失败。
// 前提：pnpm verify launch --lane 起好了车道；walk start 自己在车道上新建一条，时刻取卡里的 at（默认 2026-09-30 15:30 北京时间）。
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fmtSeconds, isDirty, killGroup, pidAlive, ROOT, shortCommit, VERIFY_DIR, waitUntil } from './common.mjs'
import { resolvePack } from './evidence.mjs'
import { laneState } from './lane-session.mjs'
import { loadTaskCard, parseWalkAction, susScore, taskCardIds, WalkRefusal, ACTIONS } from './walk-core.mjs'

const rel = (path) => relative(ROOT, path)
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function usage() {
  console.error('用法：pnpm verify walk <任务卡> <动作> [参数…]\n')
  for (const [name, text] of Object.entries(ACTIONS)) console.error(`  ${name.padEnd(7)}${text}`)
  console.error(`\n任务卡：${taskCardIds().join('、')}`)
  return 2
}

/** 还活着的走查会话（任一证据包里 session.json 的进程还在）：[{ pack, pid }]。cleanup 用它收尾。 */
export function liveWalkSessions(root = VERIFY_DIR) {
  if (!existsSync(root)) return []
  return readdirSync(root)
    .map((name) => join(root, name))
    .map((pack) => ({ pack, session: readJson(join(pack, 'session.json')) }))
    .filter(({ session }) => session && pidAlive(session.pid))
    .map(({ pack, session }) => ({ pack, pid: session.pid }))
}

/** 关掉所有走查后台进程（连子孙，它们各占一个进程组）。返回关了几个。 */
export function stopWalkSessions(root = VERIFY_DIR) {
  const sessions = liveWalkSessions(root)
  for (const { pid } of sessions) killGroup(pid, 'SIGTERM')
  return sessions.length
}

async function start(cardId, argv) {
  const card = loadTaskCard(cardId)
  const fresh = argv.includes('--fresh')
  const lane = await laneState()
  if (lane.error) return (console.error(lane.error), 1)
  const old = resolvePack(`walk-${cardId}`)
  if (old && liveWalkSessions().some((live) => live.pack === old)) {
    console.error(`「${cardId}」的走查还在进行：继续用 walk ${cardId} <动作>，或先 done。`)
    return 1
  }
  const pack = join(VERIFY_DIR, `${shortCommit()}-walk-${cardId}`)
  rmSync(pack, { recursive: true, force: true })
  mkdirSync(pack, { recursive: true })
  writeFileSync(
    join(pack, 'walk.json'),
    `${JSON.stringify({ card, fresh, commit: shortCommit(), dirty: isDirty() }, null, 2)}\n`,
  )
  const log = join(pack, 'daemon.log')
  const fd = openSync(log, 'w')
  const child = spawn(process.execPath, [join(import.meta.dirname, 'walk-daemon.mjs'), pack], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', fd, fd],
  })
  closeSync(fd)
  child.unref()
  try {
    await waitUntil(
      '走查会话就绪',
      async () => {
        if (child.exitCode !== null)
          throw new Error(`后台进程退出了（${child.exitCode}）：\n${readFileSync(log, 'utf8').trimEnd()}`)
        return existsSync(join(pack, 'session.json'))
      },
      { timeoutMs: 90_000, everyMs: 300 },
    )
  } catch (error) {
    killGroup(child.pid, 'SIGTERM')
    console.error(`start 失败：${error.message}`)
    return 1
  }
  const first = readJson(join(pack, 'manifest.json')).steps[0]
  console.log(`任务：${card.goal}`)
  console.log(`预算：${card.budget.steps} 步、${card.budget.minutes} 分钟（note、shot 不占步数）；超了自动判失败。`)
  console.log(fresh ? '从开屏页起，像第一次打开的新用户。' : '已经在看板前，行情源已连好。')
  console.log(`第一屏截图：${rel(join(pack, first.screenshot))}（用图片查看工具打开它，只看屏幕；别读仓库代码与文档）`)
  console.log(
    `下一步：pnpm verify walk ${cardId} click <x> <y> | type … | press … | scroll … | wait … | note … | done 成功|失败 原因`,
  )
  return 0
}

async function send(cardId, words) {
  const pack = resolvePack(`walk-${cardId}`)
  const session = pack && readJson(join(pack, 'session.json'))
  if (!session || !pidAlive(session.pid)) {
    const manifest = pack && readJson(join(pack, 'manifest.json'))
    console.error(
      manifest?.status === 'done'
        ? `「${cardId}」的走查已经结束（${manifest.result.success ? '成功' : '失败'}：${manifest.result.reason}）。要重走先 walk ${cardId} start。`
        : `「${cardId}」没有在进行的走查：先 pnpm verify walk ${cardId} start`,
    )
    return 1
  }
  let reply
  try {
    const response = await fetch(`http://127.0.0.1:${session.port}/act`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ words }),
      signal: AbortSignal.timeout(60_000),
    })
    reply = { status: response.status, body: await response.json() }
  } catch (error) {
    console.error(`走查会话没应答：${error.message}`)
    return 1
  }
  if (!reply.body.ok) return (console.error(reply.body.message), 1)
  const { entry, note, ended, message, actionsUsed, budget, elapsedMs } = reply.body
  if (note) return (console.log(`记下了：${note}`), 0)
  const where = entry.x === null ? '' : ` (${entry.x}, ${entry.y})`
  console.log(
    `第 ${entry.n} 步 ${entry.action}${where}（${fmtSeconds(entry.ms)}）→ ${rel(join(pack, entry.screenshot))}`,
  )
  if (message) console.log(message)
  if (ended) {
    console.log(
      `走查结束。证据包 ${rel(pack)}；填 SUS：pnpm verify walk ${cardId} sus <十个 1–5 的分>；汇总：pnpm verify report`,
    )
  } else {
    console.log(`已用 ${actionsUsed}/${budget.steps} 步，${(elapsedMs / 60_000).toFixed(1)}/${budget.minutes} 分钟`)
  }
  return 0
}

/** done 之后填 SUS：直接写 manifest（后台进程已经退出）。 */
function recordSus(cardId, scores) {
  const pack = resolvePack(`walk-${cardId}`)
  const path = pack && join(pack, 'manifest.json')
  const manifest = path && readJson(path)
  if (!manifest || manifest.status !== 'done') return (console.error('先 done 结束走查，再填 SUS'), 1)
  manifest.sus = { scores, score: susScore(scores) }
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`SUS ${manifest.sus.score} 分（0–100；68 是行业平均）。`)
  return 0
}

export async function walk(argv) {
  const [cardId, ...words] = argv
  if (!cardId) return usage()
  if (words.length === 0) {
    const card = (() => {
      try {
        return loadTaskCard(cardId)
      } catch (error) {
        return error
      }
    })()
    if (card instanceof Error) return (console.error(card.message), usage())
    console.log(
      `${card.id}：${card.goal}（预算 ${card.budget.steps} 步 / ${card.budget.minutes} 分钟）\n开始：pnpm verify walk ${card.id} start`,
    )
    return 0
  }
  try {
    const { action, args } = parseWalkAction(words)
    if (action === 'start') return await start(cardId, words)
    if (action === 'sus') return recordSus(cardId, args.scores)
    return await send(cardId, words)
  } catch (error) {
    if (error instanceof WalkRefusal) return (console.error(error.message), 2)
    console.error(error.message)
    return 1
  }
}
