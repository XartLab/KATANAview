// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify walk 的纯逻辑：动作白名单（受限驱动的「受限」就在这里）、任务卡、SUS 算分、预算。不碰浏览器与文件系统（读卡除外），单测直接测。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './common.mjs'
import { parseFrontmatter } from './map.mjs'
import { DEFAULT_AT, VIEWPORT } from './lane-session.mjs'

export const TASKS_DIR = join(ROOT, '.claude', 'skills', 'verify-katanaview', 'tasks')

/** 走查的 Agent 能做的动作：只有这些。没有选择器、eval、snapshot、DOM 读取，从工具层面保证「只看屏幕」（#2207 已定）。 */
export const ACTIONS = {
  start: '开始走查（只能一次）：打印任务，开浏览器，截第一张图。--fresh 从开屏页起，像从没装过的新用户',
  shot: '截一张当前屏幕',
  click: 'click <x> <y>：点屏幕坐标（1600×900）',
  type: 'type <文字>：在当前焦点里打字',
  press: 'press <键>：按一个键，例：Enter、Escape、Tab、Control+k',
  scroll: 'scroll <up|down|left|right> [像素，默认 400]：在上次鼠标所在处滚动',
  wait: 'wait <毫秒>：等界面（最多 10000）',
  note: 'note <想法>：出声想（记下看到什么、犹豫什么、以为什么）；记在下一个动作上',
  done: 'done <成功|失败> <原因>：结束走查，写结论',
  sus: 'sus <十个 1–5 的分>：结束之后填 SUS 十题（rubric/walk.md）',
}

export class WalkRefusal extends Error {}

const num = (text, what) => {
  const value = Number(text)
  if (text === undefined || text === '' || !Number.isFinite(value))
    throw new WalkRefusal(`${what}要是数字，收到「${text ?? ''}」`)
  return value
}

/**
 * 把「动作名 参数…」解析成 { action, args }；不在白名单里的动作、参数不对的一律抛 WalkRefusal。
 * eval、find、snapshot、click-selector 这类「读 DOM」的能力不存在，不是被藏起来而是没有。
 */
export function parseWalkAction(words) {
  const [action, ...rest] = words
  if (!action || !Object.hasOwn(ACTIONS, action))
    throw new WalkRefusal(
      `没有「${action ?? ''}」这个动作。走查只能看屏幕、点坐标、打字、按键、滚动、等、记想法、结束：\n${Object.entries(
        ACTIONS,
      )
        .map(([name, text]) => `  ${name.padEnd(7)}${text}`)
        .join('\n')}`,
    )
  switch (action) {
    case 'click': {
      const x = num(rest[0], 'x')
      const y = num(rest[1], 'y')
      if (x < 0 || y < 0 || x >= VIEWPORT.width || y >= VIEWPORT.height)
        throw new WalkRefusal(`坐标 (${x}, ${y}) 在屏幕外（${VIEWPORT.width}×${VIEWPORT.height}）`)
      return { action, args: { x: Math.round(x), y: Math.round(y) } }
    }
    case 'type':
      if (rest.length === 0) throw new WalkRefusal('type 后面要跟文字')
      return { action, args: { text: rest.join(' ') } }
    case 'press':
      if (rest.length !== 1) throw new WalkRefusal('press 后面跟一个键，例：Enter、Control+k')
      return { action, args: { key: rest[0] } }
    case 'scroll': {
      const direction = rest[0]
      if (!['up', 'down', 'left', 'right'].includes(direction))
        throw new WalkRefusal('scroll 的方向是 up、down、left、right')
      const amount = rest[1] === undefined ? 400 : num(rest[1], '像素')
      return { action, args: { direction, amount: Math.min(Math.max(Math.round(amount), 1), 3000) } }
    }
    case 'wait':
      return { action, args: { ms: Math.min(Math.max(Math.round(num(rest[0], '毫秒')), 0), 10_000) } }
    case 'note':
      if (rest.length === 0) throw new WalkRefusal('note 后面要跟想法')
      return { action, args: { text: rest.join(' ') } }
    case 'done': {
      const verdict = rest[0]
      if (verdict !== '成功' && verdict !== '失败')
        throw new WalkRefusal('done 的第一个参数是「成功」或「失败」，后面写原因')
      if (rest.length < 2) throw new WalkRefusal('done 要写原因：成功写读到了什么，失败写卡在哪')
      return { action, args: { success: verdict === '成功', reason: rest.slice(1).join(' ') } }
    }
    case 'sus': {
      const scores = rest.map(Number)
      if (scores.length !== 10 || scores.some((score) => !Number.isInteger(score) || score < 1 || score > 5))
        throw new WalkRefusal('sus 要十个 1–5 的整数，按 rubric/walk.md 里 SUS 十题的顺序')
      return { action, args: { scores } }
    }
    default:
      return { action, args: {} }
  }
}

/** SUS 总分（0–100）：奇数题（第 1、3…9 题）得分减 1，偶数题用 5 减得分，加起来乘 2.5。 */
export function susScore(scores) {
  const sum = scores.reduce((total, score, index) => total + (index % 2 === 0 ? score - 1 : 5 - score), 0)
  return sum * 2.5
}

/** 任务卡：frontmatter（id、goal、success、budget、at、board、features）+ 正文。budget 写「步数 / 分钟」，例：30 / 12。 */
export function parseTaskCard(text) {
  const meta = parseFrontmatter(text)
  if (!meta) throw new Error('任务卡没有 frontmatter')
  for (const key of ['id', 'goal', 'success', 'budget', 'board']) if (!meta[key]) throw new Error(`任务卡缺 ${key}`)
  const budget = /^(\d+)\s*\/\s*(\d+)$/.exec(meta.budget)
  if (!budget) throw new Error(`budget 要写成「步数 / 分钟」，例：30 / 12，读到「${meta.budget}」`)
  return {
    id: meta.id,
    goal: meta.goal,
    success: meta.success,
    budget: { steps: Number(budget[1]), minutes: Number(budget[2]) },
    at: meta.at || DEFAULT_AT,
    board: meta.board === 'none' ? null : meta.board,
    features: Array.isArray(meta.features) ? meta.features : [],
    body: text.replace(/^---\n[\s\S]*?\n---\n/, '').trim(),
  }
}

export const taskCardIds = (dir = TASKS_DIR) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.md') && name !== 'README.md')
    .map((name) => name.replace(/\.md$/, ''))
    .sort()

export function loadTaskCard(id, dir = TASKS_DIR) {
  if (!taskCardIds(dir).includes(id)) throw new Error(`没有任务卡「${id}」。可用的：${taskCardIds(dir).join('、')}`)
  return parseTaskCard(readFileSync(join(dir, `${id}.md`), 'utf8'))
}

/** 预算检查：已用步数（start、note、done、sus、shot 不算）、已用毫秒。超了返回原因，没超返回 null。 */
export function overBudget(card, { actions, elapsedMs }) {
  if (actions >= card.budget.steps) return `超预算：用满了 ${card.budget.steps} 步`
  if (elapsedMs >= card.budget.minutes * 60_000) return `超预算：用满了 ${card.budget.minutes} 分钟`
  return null
}

/** 不占步数的动作。 */
export const FREE_ACTIONS = new Set(['start', 'note', 'shot', 'done', 'sus'])

/** note 的前缀约定（rubric/walk.md）：report 按它们统计。 */
export const NOTE_KINDS = ['卡点', '走错', '读不懂', '数对不上', '看懂']
export const noteKind = (text) =>
  NOTE_KINDS.find((kind) => text.startsWith(`${kind}：`) || text.startsWith(`${kind}:`)) ?? null
