// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify report [包…]：把证据包（drive 的旅程、walk 的走查、look 的量尺）汇成一份 Markdown 与一页自包含 HTML（#2207）。
// 不给参数就取 .verify/ 下每个名字最新的一个包。输出 .verify/report/report.md 与 report.html；目标 10 秒内（只读文件、不开浏览器）。
// 内容：走查任务表（成功、步数、耗时、走错）、SUS、卡点排行、样子指标表、给评审的并排图清单（我们的图与本机参照图的位置，参照图只在本机，不上传）。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fmtSeconds, parseArgs, ROOT, VERIFY_DIR } from './common.mjs'
import { resolvePack } from './evidence.mjs'
import { FREE_ACTIONS, noteKind } from './walk-core.mjs'

const esc = (text) =>
  String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const cell = (text) =>
  String(text ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ')
const pct = (value) => (value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`)

/** 读包：[{ dir, name, manifest }]。names 为空取每个名字最新的。 */
export function loadPacks(names, root = VERIFY_DIR) {
  if (names.length > 0)
    return names.map((name) => {
      const dir = resolvePack(name, root)
      if (!dir) throw new Error(`找不到证据包「${name}」（包在 ${root}）`)
      return { dir, name: dir.split('/').pop(), manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) }
    })
  if (!existsSync(root)) return []
  const latest = new Map()
  for (const name of readdirSync(root)) {
    const file = join(root, name, 'manifest.json')
    if (!existsSync(file)) continue
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    const key = manifest.journey ?? name
    const mtime = statSync(file).mtimeMs
    if (!latest.has(key) || latest.get(key).mtime < mtime)
      latest.set(key, { dir: join(root, name), name, manifest, mtime })
  }
  return [...latest.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ dir, name, manifest }) => ({ dir, name, manifest }))
}

/** 一次走查的统计：动作数、各类 note 的数、「看懂」前用了几步。 */
export function walkStats(manifest) {
  const notes = manifest.steps.filter((step) => step.action === 'note')
  const count = (kind) => notes.filter((note) => noteKind(note.args.text) === kind).length
  let actions = 0
  let firstGlance = null
  for (const step of manifest.steps) {
    if (step.action === 'note') {
      if (firstGlance === null && noteKind(step.args.text) === '看懂') firstGlance = actions
    } else if (!FREE_ACTIONS.has(step.action)) actions += 1
  }
  return {
    actions,
    wrongTurns: count('走错'),
    stuck: count('卡点'),
    unreadable: count('读不懂'),
    numbersOff: count('数对不上'),
    firstGlance,
  }
}

/** 卡点排行：所有走查里「卡点 / 走错 / 读不懂 / 数对不上」的 note，按「在……」这一段归并，出现在越多张卡里越靠前，同样多的先出现的靠前。 */
export function stuckRanking(walks) {
  const groups = new Map()
  for (const { manifest } of walks) {
    for (const step of manifest.steps) {
      if (step.action !== 'note') continue
      const kind = noteKind(step.args.text)
      if (!kind || kind === '看懂') continue
      const body = step.args.text.slice(kind.length + 1).trim()
      const where = body.split(/[，,；;]/)[0] || body
      const key = `${kind}：${where}`
      const group = groups.get(key) ?? { key, kind, where, cards: new Set(), texts: [], first: step.n }
      group.cards.add(manifest.card.id)
      group.texts.push({ card: manifest.card.id, text: body })
      group.first = Math.min(group.first, step.n)
      groups.set(key, group)
    }
  }
  return [...groups.values()].sort(
    (a, b) => b.cards.size - a.cards.size || b.texts.length - a.texts.length || a.first - b.first,
  )
}

const LOOK_COLUMNS = [
  ['格', (t) => t.tiles],
  ['空态格', (t) => t.emptyStateTiles],
  ['数据格', (t) => t.visibleDataCells],
  ['字号种', (t) => t.fontSizeKinds],
  ['最小字号', (t) => (t.minFontPx === null ? '—' : `${t.minFontPx}px`)],
  ['对比度不达标', (t) => `${t.contrastFailing}/${t.contrastChecked}`],
  ['截断', (t) => t.truncatedCells],
  ['空白', (t) => pct(t.whitespaceRatio)],
  ['数字列没右对齐', (t) => `${t.numericColumnsNotRightAligned}/${t.numericColumns}`],
  ['小数位不一致', (t) => t.numericColumnsMixedDecimals],
  ['系统外颜色', (t) => t.offSystemColors],
]

/** 给评审的并排图：我们的整屏图，与本机参照图 .verify/refs/<看板>/ 下有没有放（有就列文件名）。refsOf 可注入。 */
export function sideBySide(looks, refsOf) {
  return looks.map(({ dir, manifest }) => {
    const refs = refsOf(manifest.board)
    return {
      board: manifest.board,
      name: manifest.boardName,
      ours: join(dir, manifest.screenshots?.full ?? 'full.png'),
      refs,
    }
  })
}

/** @param {{ refsOf?: (board: string) => string[], image?: (file: string) => string | null }} [hooks] */
export function buildReport(packs, { refsOf = () => [], image } = {}) {
  const walks = packs.filter((pack) => pack.manifest.kind === 'walk')
  const looks = packs.filter((pack) => pack.manifest.kind === 'look')
  const drives = packs.filter((pack) => !pack.manifest.kind)
  const commits = [...new Set(packs.map((pack) => pack.manifest.commit))]
  const md = []
  const html = []
  const heading = (text, level = 2) => {
    md.push(`${'#'.repeat(level)} ${text}`, '')
    html.push(`<h${level}>${esc(text)}</h${level}>`)
  }
  const table = (head, rows) => {
    md.push(
      `| ${head.join(' | ')} |`,
      `| ${head.map(() => '---').join(' | ')} |`,
      ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
      '',
    )
    html.push(
      `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table>`,
    )
  }
  const para = (text) => {
    md.push(text, '')
    html.push(`<p>${esc(text)}</p>`)
  }

  heading('验证报告', 1)
  para(
    `提交 ${commits.join('、') || '—'}；${packs.length} 个证据包：走查 ${walks.length}、样子 ${looks.length}、旅程 ${drives.length}。证据都在 .verify/，截图不带账号（车道没有登录态）。`,
  )
  table(
    ['类型', '包', '提交', '结果', '用时'],
    packs.map(({ name, manifest }) => [
      manifest.kind === 'walk' ? '走查' : manifest.kind === 'look' ? '样子' : '旅程',
      name,
      manifest.commit,
      manifest.kind === 'walk'
        ? manifest.status === 'done'
          ? manifest.result.success
            ? '自报成功'
            : '自报失败'
          : '没走完'
        : manifest.status === 'passed' || manifest.status === 'done'
          ? '完成'
          : manifest.status,
      fmtSeconds(manifest.durationMs ?? 0),
    ]),
  )

  if (walks.length > 0) {
    heading('任务走查')
    para('「结论」是走查者自报的；「判据」是任务卡里的成功标准，评审拿它核对结论（走查者看不到判据）。')
    table(
      ['任务', '目标', '结论', '判据', '步数', '耗时', '走错', '卡点', '读不懂', '数对不上', '几步看懂', 'SUS'],
      walks.map(({ manifest }) => {
        const stats = walkStats(manifest)
        return [
          manifest.card.id,
          manifest.card.goal,
          manifest.result ? `${manifest.result.success ? '成功' : '失败'}：${manifest.result.reason}` : '没走完',
          manifest.card.success,
          `${stats.actions}/${manifest.card.budget.steps}`,
          `${fmtSeconds(manifest.durationMs)}/${manifest.card.budget.minutes} 分`,
          stats.wrongTurns,
          stats.stuck,
          stats.unreadable,
          stats.numbersOff,
          stats.firstGlance === null ? '—' : stats.firstGlance,
          manifest.sus ? manifest.sus.score : '—',
        ]
      }),
    )
    const ranking = stuckRanking(walks)
    heading('卡点排行', 3)
    if (ranking.length === 0) para('这批走查没有记卡点、走错、读不懂、数对不上。')
    else
      table(
        ['#', '类别', '在哪', '几张卡', '原话'],
        ranking.map((group, index) => [
          index + 1,
          group.kind,
          group.where,
          group.cards.size,
          group.texts.map((t) => `${t.card}：${t.text}`).join(' / '),
        ]),
      )
    const sus = walks.filter(({ manifest }) => manifest.sus)
    heading('SUS', 3)
    if (sus.length === 0) para('没有人填 SUS。')
    else {
      table(
        ['任务', '分（0–100）', '十题'],
        sus.map(({ manifest }) => [manifest.card.id, manifest.sus.score, manifest.sus.scores.join(' ')]),
      )
      para(
        `平均 ${(sus.reduce((sum, { manifest }) => sum + manifest.sus.score, 0) / sus.length).toFixed(1)}（68 是行业平均；样本是几次走查，只当方向看）。`,
      )
    }
  }

  if (looks.length > 0) {
    heading('样子指标')
    para(
      '机器量的，不是评分；评分由评审照 rubric/look.md 打。对比度是自己按 WCAG 公式算的（仓库没有 axe-core），空白占比是 8 像素格里没被文字或图盖到的比例。',
    )
    table(
      ['看板', '时刻', ...LOOK_COLUMNS.map(([name]) => name), '用时'],
      looks.map(({ manifest }) => [
        `${manifest.board}（${manifest.boardName}）`,
        manifest.at,
        ...LOOK_COLUMNS.map(([, get]) => get(manifest.totals)),
        `${fmtSeconds(manifest.durationMs)}${manifest.overBudget ? '（超时）' : ''}`,
      ]),
    )
    heading('并排图清单（给评审）', 3)
    table(
      ['看板', '我们的图', '参照图（本机 .verify/refs/<看板>/，不上传）'],
      sideBySide(looks, refsOf).map((row) => [
        `${row.board}（${row.name}）`,
        relative(ROOT, row.ours),
        row.refs.length > 0 ? row.refs.join('、') : '没放：把复盘吧、TradingView、OpenBB 的同屏截图放进去',
      ]),
    )
  }

  if (drives.length > 0) {
    heading('功能旅程')
    table(
      ['旅程', '结果', '步数', '用时', '待办'],
      drives.map(({ manifest }) => [
        manifest.journey,
        manifest.status === 'passed' ? '通过' : '没过',
        manifest.steps.length,
        fmtSeconds(manifest.durationMs),
        manifest.todo?.length ?? 0,
      ]),
    )
  }

  // HTML 里嵌图：样子的整屏图，走查的每张截图（每包最多 12 张，超的只留首尾）。
  const gallery = []
  for (const { dir, manifest } of looks)
    gallery.push({ title: `${manifest.board} 整屏`, file: join(dir, manifest.screenshots?.full ?? 'full.png') })
  for (const { dir, manifest } of walks) {
    const shots = manifest.steps.filter((step) => step.screenshot)
    const picked = shots.length > 12 ? [...shots.slice(0, 6), ...shots.slice(-6)] : shots
    for (const step of picked)
      gallery.push({
        title: `${manifest.card.id} 第 ${step.n} 步 ${step.action}${step.x === null ? '' : ` (${step.x}, ${step.y})`}${step.thought ? `：${step.thought}` : ''}`,
        file: join(dir, step.screenshot),
      })
  }
  if (gallery.length > 0) {
    html.push('<h2>截图</h2><div class="gallery">')
    for (const item of gallery) {
      const data = image ? image(item.file) : null
      html.push(
        `<figure>${data ? `<img src="data:image/png;base64,${data}" alt="${esc(item.title)}">` : `<div class="missing">${esc(item.file)}</div>`}<figcaption>${esc(item.title)}</figcaption></figure>`,
      )
    }
    html.push('</div>')
  }

  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>验证报告</title><style>
body{font:14px/1.5 system-ui,sans-serif;max-width:1500px;margin:24px auto;padding:0 16px;background:#0d0d0d;color:#cdcdcd}
h1,h2,h3{color:#fff}table{border-collapse:collapse;margin:8px 0 20px;width:100%}th,td{border:1px solid #333;padding:4px 8px;text-align:left;vertical-align:top}th{background:#141414}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:12px}figure{margin:0}img{width:100%;border:1px solid #333}figcaption{font-size:12px;color:#a0a0a0}.missing{padding:20px;border:1px dashed #333}
</style></head><body>${html.join('\n')}</body></html>`
  return { md: md.join('\n'), html: page }
}

export async function report(argv) {
  const { positional } = parseArgs(argv)
  const started = Date.now()
  let packs
  try {
    packs = loadPacks(positional)
  } catch (error) {
    console.error(error.message)
    return 1
  }
  if (packs.length === 0) {
    console.error(`${VERIFY_DIR} 里没有证据包：先 pnpm verify drive / walk / look`)
    return 1
  }
  const refsOf = (board) => {
    const dir = join(VERIFY_DIR, 'refs', board)
    return existsSync(dir) ? readdirSync(dir).filter((name) => /\.(png|jpe?g)$/.test(name)) : []
  }
  const image = (file) => (existsSync(file) ? readFileSync(file).toString('base64') : null)
  const { md, html } = buildReport(packs, { refsOf, image })
  const out = join(VERIFY_DIR, 'report')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'report.md'), md)
  writeFileSync(join(out, 'report.html'), html)
  console.log(
    `report：${packs.length} 个包，${fmtSeconds(Date.now() - started)}；${relative(ROOT, join(out, 'report.md'))}、${relative(ROOT, join(out, 'report.html'))}`,
  )
  return 0
}
