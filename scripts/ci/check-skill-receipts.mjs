// SPDX-License-Identifier: AGPL-3.0-only
// 技能回执门禁（k-atana#2781「skill 产出要变成合并门禁」）：AGENTS.md 要求改界面的 PR 贴点过之后的截图、
// 数据展示面板交付前过 break-ui、有动效代码过 review-animations。这些原来只靠作者自觉，漏了没人发现。
// 现在 PR 正文里要有对应回执，缺了 CI 红，错误信息写明怎么补。回执是作者自述，检查只保证「不能悄悄跳过」：
// 写「不适用」要给理由，理由留在正文里供独立审抽查。
//
// 用法：node scripts/ci/check-skill-receipts.mjs <base> <head>
//   正文、标题、作者、创建时间走环境变量 PR_BODY / PR_TITLE / PR_AUTHOR / PR_CREATED_AT；
//   有 GITHUB_TOKEN + PR_NUMBER + GITHUB_REPOSITORY 时改读 API 里的最新正文（改正文后重跑检查不用再推提交）。
// 退出码：0 通过或豁免；1 缺回执；2 用法或 git 出错。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// 这个日期之前开的 PR 不管（k-atana#2906 同一做法：只约束新开的）。
export const CUTOFF = '2026-12-10'

const TEST_FILE = /(\.test\.|\.spec\.|\/__tests__\/|\/e2e\/)/
const UI_CODE = /^(src\/panels|packages\/chart\/src)\/.+\.(tsx?|css)$/
const DATA_PANEL = /^src\/panels\/.+\.tsx$/
const CODE = /^(src|packages\/[^/]+\/src)\/.+\.(tsx?|css)$/
// 动效代码的特征：关键帧、transition/animation 声明、animate()/spring 调用、motion token。不含 prefers-reduced-motion（产品不跟）。
const MOTION =
  /(@keyframes|\btransition(-[a-z]+)?\s*:|\banimation(-[a-z]+)?\s*:|\banimate\(|\buseSpring\b|\bspring\(|var\(--(?:motion|ease|duration)|--motion-)/
const IMAGE = /(!\[[^\]]*\]\([^)]+\)|<img\s)/i
const SHA = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/
const EXEMPT_TITLE = /^(batch|docs|chore|test|ci)(\(.+\))?!?:/i

const isCode = (file) => !TEST_FILE.test(file)

export function isBot(author) {
  return typeof author === 'string' && author.endsWith('[bot]')
}

// 输入是 `git diff -U0` 的输出，返回 文件 → 新增行文本。
export function parseAddedLines(diff) {
  const added = new Map()
  let file = null
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null
      if (file && !added.has(file)) added.set(file, [])
    } else if (file && line.startsWith('+') && !line.startsWith('+++')) {
      added.get(file).push(line.slice(1))
    }
  }
  return new Map([...added].map(([name, lines]) => [name, lines.join('\n')]))
}

function receipt(body, key) {
  const match = new RegExp(`^[ \\t]*(?:[-*][ \\t]*)?${key}[ \\t]*[:：][ \\t]*(.+)$`, 'im').exec(body)
  return match ? match[1].trim() : null
}

// 理由要像理由：不空、不是占位、够长。
function isReason(text) {
  return text.length >= 4 && !/^<.*>$/.test(text) && !/^(无|没有|n\/a|none|-+|\.+)$/i.test(text)
}

function skipReason(value) {
  const match = /^不适用[:：]\s*(.+)$/.exec(value)
  return match && isReason(match[1].trim()) ? match[1].trim() : null
}

export function evaluate({ title = '', body = '', author = '', createdAt = '', files = [], added = new Map() }) {
  if (isBot(author)) return []
  if (createdAt && createdAt.slice(0, 10) < CUTOFF) return []
  if (EXEMPT_TITLE.test(title)) return []

  const problems = []
  const uiFiles = files.filter((f) => UI_CODE.test(f) && isCode(f))
  const dataPanels = files.filter((f) => DATA_PANEL.test(f) && isCode(f))
  const motionFiles = files.filter((f) => CODE.test(f) && isCode(f) && MOTION.test(added.get(f) ?? ''))

  if (uiFiles.length > 0 && !(IMAGE.test(body) && SHA.test(body))) {
    problems.push(
      `改了界面代码（${uiFiles[0]} 等 ${uiFiles.length} 个）：正文要贴点过之后的截图（![说明](链接)）并写出截图对应的提交号` +
        '（AGENTS.md「独立审」，2026-11-17 用户定）。',
    )
  }

  if (dataPanels.length > 0) {
    const value = receipt(body, 'break-ui')
    if (value === null) {
      problems.push(
        `改了数据展示面板（${dataPanels[0]}）：正文加一行「break-ui: <拿了哪些最坏情况数据压它、结果>」，` +
          '或「break-ui: 不适用: <理由>」（AGENTS.md「界面技能」；最坏情况见 .claude/skills/break-ui/SKILL.md）。',
      )
    } else if (/^不适用/.test(value) ? !skipReason(value) : !isReason(value)) {
      problems.push(`break-ui 回执是占位或太短（${value}）：写清压了什么数据、看到什么。`)
    }
  }

  if (motionFiles.length > 0) {
    const value = receipt(body, 'review-animations')
    if (value === null) {
      problems.push(
        `新增了动效代码（${motionFiles[0]}）：正文加一行「review-animations: Approve」，或「review-animations: 不适用: <理由>」` +
          '（AGENTS.md「界面技能」；结论是 Block 就修到 Approve）。',
      )
    } else if (/^(Block|拦)/i.test(value)) {
      problems.push('review-animations 结论是 Block：修到 Approve 再改成「review-animations: Approve」。')
    } else if (!/^(Approve|通过)/i.test(value) && !skipReason(value)) {
      problems.push(`review-animations 回执看不懂（${value}）：写「Approve」或「不适用: <理由>」。`)
    }
  }

  return problems
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

async function liveBody(env) {
  const { GITHUB_TOKEN: token, PR_NUMBER: number, GITHUB_REPOSITORY: repo, GITHUB_API_URL: api } = env
  if (!token || !number || !repo) return null
  try {
    const res = await fetch(`${api || 'https://api.github.com'}/repos/${repo}/pulls/${number}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    })
    if (!res.ok) return null
    return (await res.json()).body ?? ''
  } catch {
    return null
  }
}

async function main(argv, env) {
  const [base, head] = argv
  if (!base || !head) {
    console.error('用法：node scripts/ci/check-skill-receipts.mjs <base> <head>')
    return 2
  }
  let files
  let diff
  try {
    files = git(['diff', '--name-only', '--no-renames', base, head]).split('\n').filter(Boolean)
    diff = git(['diff', '-U0', '--no-renames', base, head])
  } catch (error) {
    console.error(`读取改动失败（${base}..${head}）：${error.message}`)
    return 2
  }
  const body = (await liveBody(env)) ?? env.PR_BODY ?? ''
  const problems = evaluate({
    title: env.PR_TITLE ?? '',
    body,
    author: env.PR_AUTHOR ?? '',
    createdAt: env.PR_CREATED_AT ?? '',
    files,
    added: parseAddedLines(diff),
  })
  if (problems.length === 0) {
    console.log('技能回执检查通过（没有要补的回执，或该 PR 豁免）。')
    return 0
  }
  console.error('技能回执缺失：')
  for (const problem of problems) console.error(`  - ${problem}`)
  console.error('补完正文后直接重跑这个检查即可，不用再推提交。')
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env)
}
