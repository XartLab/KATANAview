// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm merge:batch <PR号...>`（#1346）：合并队列「整批测一次」。
// 从最新 main 起一个临时分支，按给的顺序把各 PR 的头逐个合进来（每个都走 merge:main 的机械解冲突；有真冲突的跳过并记下），
// 在合起来的结果上只跑一次门禁。绿了：这批都可以合。红了：找出让它红的 PR（二分），剩下的再验证一次。
// 只读远端、不推送、不合并、不改任何 PR 分支；临时分支与 refs/merge-batch/* 用完删掉；当前分支和工作区不变。
//
// 找红的办法（前缀二分）：全部红 → 在「前缀 [0,k) 红」上二分出最小的 k，第 k 个 PR 就是让它红的（前面的加起来是绿的，
// 加上它红了，所以连「两个 PR 各自绿、合起来红」的相互影响也归给后到的那个）；去掉它，剩下的再测，直到绿。
// e2e 默认门禁里挑哪些：PR 改到的 spec，加 e2e/impact.json 按改动路径映射来的（e2e-impact.mjs，超过 25 个按规则具体程度挑到 25 个）。
// 门禁（默认全套，环境变量换掉）：
//   MERGE_BATCH_GATE       整串 shell 命令，替换默认的 `pnpm test && pnpm typecheck && pnpm build && pnpm lint:first-screen`（+ e2e）；
//                          环境里有 MERGE_BATCH_PRS（这次合进来的 PR 号，空格分隔）与 MERGE_BATCH_E2E_FILES
//   MERGE_BATCH_E2E_ARGS   默认 e2e 命令的额外参数（默认没有）
//   MERGE_BATCH_INSTALL    合出的结果改了 lockfile 时先跑的命令（默认 pnpm install --frozen-lockfile）
//   MERGE_BATCH_EXTRACT    合 .po 冲突后的去重排序命令，同 merge:main 的 MERGE_MAIN_EXTRACT
//   MERGE_BATCH_OUT        报告与日志的目录（默认系统临时目录下的 katana-merge-batch）
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectE2e } from './e2e-impact.mjs'
import { git, gitOut, sh } from './git.mjs'
import { DEFAULT_EXTRACT, isDirty, mergeInto } from './merge-main.mjs'

const DEFAULT_GATE = 'pnpm test && pnpm typecheck && pnpm build && pnpm lint:first-screen'
const DEFAULT_INSTALL = 'pnpm install --frozen-lockfile'
// 报告与日志默认写进系统临时目录：仓库里的代码不引用草稿目录（AGENTS.md「开工前」），想放草稿目录就设 MERGE_BATCH_OUT。
const DEFAULT_OUT = join(tmpdir(), 'katana-merge-batch')

const stamp = (d) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, '')
    .replace('T', '-')
const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒` : `${s.toFixed(1)} 秒`)

/**
 * @param {object} o
 * @param {string} o.cwd 仓库根
 * @param {number[]} o.prs PR 号，按这个顺序合
 * @param {string} [o.gate] 门禁命令（整串 shell），不给就是默认全套
 * @param {string} [o.e2eArgs] 默认门禁里 e2e 命令的额外参数
 * @param {string} [o.install] lockfile 变了先跑的命令
 * @param {string} [o.extract] 合 .po 冲突后的命令
 * @param {string} [o.outDir] 报告目录
 * @param {Date} [o.now]
 * @param {(s: string) => void} [o.log]
 */
export function mergeBatch({
  cwd,
  prs,
  gate,
  e2eArgs = '',
  install = DEFAULT_INSTALL,
  extract = DEFAULT_EXTRACT,
  outDir = DEFAULT_OUT,
  now = new Date(),
  log = () => {},
}) {
  if (isDirty(cwd)) throw new Error('工作区有没提交的改动，先提交或还原再跑。')
  const id = stamp(now)
  const orig = gitOut(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const origSha = gitOut(cwd, ['rev-parse', 'HEAD'])
  const tmp = `merge-batch/${id}`
  const refBase = `refs/merge-batch/${id}`
  const baseRef = `${refBase}/main`
  const prRef = (n) => `${refBase}/pr-${n}`
  const logDir = join(outDir, `merge-batch-${id}-logs`)
  const t0 = Date.now()
  const startedAt = now.toISOString()
  log(
    `当前分支 ${orig}；中途被打断的话：git merge --abort; git switch ${orig === 'HEAD' ? origSha : orig}; git branch -D ${tmp}`,
  )

  const state = {
    prs,
    base: '',
    merged: /** @type {number[]} */ ([]),
    skipped: /** @type {{ pr: number, files: string[], reason?: string }[]} */ ([]),
    mechanical: /** @type {{ pr: number, notes: string[] }[]} */ ([]),
    runs: /** @type {{ n: number, prs: number[], ok: boolean, sec: number, sha: string, e2e: string[], own: string[], mapped: string[], matched: number, cut: string[], log: string }[]} */ ([]),
    culprits: /** @type {number[]} */ ([]),
    green: /** @type {number[]} */ ([]),
    greenSha: '',
    gateText: '',
    seconds: 0,
  }
  let installedAt = origSha
  let builtKey = '' // 临时分支 HEAD 现在对应的那组 PR，同一组不重复合

  try {
    log('git fetch origin（main 与各 PR 的头）...')
    git(cwd, [
      'fetch',
      '--no-tags',
      'origin',
      `+refs/heads/main:${baseRef}`,
      ...prs.map((n) => `+refs/pull/${n}/head:${prRef(n)}`),
    ])
    state.base = gitOut(cwd, ['rev-parse', baseRef])
    git(cwd, ['switch', '-q', '-c', tmp, baseRef])

    /** 在 main 上按顺序合 list，返回合成了的和跳过的；HEAD 停在合出的结果上。 */
    const build = (list, record) => {
      git(cwd, ['reset', '-q', '--hard', state.base])
      const merged = []
      for (const n of list) {
        const r = mergeInto({ cwd, ref: prRef(n), message: `合并 PR #${n}`, extract, log })
        const notes = [
          ...r.resolved.po.map((f) => `${f} 取并集`),
          ...r.resolved.parity.map((f) => `${f} 统计取 main 的`),
          ...r.resolved.rows.map((f) => `${f} 表格行按编号三方合并`),
          ...r.resolved.adr.map((f) => `${f} 索引行按编号取并集`),
          ...r.resolved.decisions.map((f) => `${f} 两边新加的决定都留`),
          ...r.resolved.infra.map((f) => `${f} 取 main 的（PR 里这处改动被丢掉了）`),
          ...r.notes,
          ...r.resolved.fragments.map((f) => `片段改名 ${f.to}`),
          ...r.poConflicts.map((c) => `${c.file} 同一条文案两边译文不同，取了 PR 一边：${c.msgid}`),
        ]
        if (r.conflicts.length > 0 || r.errors.length > 0) {
          git(cwd, ['merge', '--abort'], { allowFail: true })
          git(cwd, ['reset', '-q', '--hard', 'HEAD'])
          const entry = { pr: n, files: r.conflicts, reason: r.errors.join('；') || undefined }
          if (record) state.skipped.push(entry)
          else if (!state.skipped.some((s) => s.pr === n))
            state.skipped.push({ ...entry, reason: `${entry.reason ?? ''}（只在子集里冲突）` })
          log(`PR #${n} 有真冲突，跳过：${r.conflicts.join('、') || entry.reason}`)
          continue
        }
        if (record && notes.length > 0) state.mechanical.push({ pr: n, notes })
        merged.push(n)
      }
      builtKey = merged.join(',')
      return merged
    }

    const cache = new Map()
    /** 在当前 HEAD（已经 build 出来的）上跑一次门禁；同一组 PR 测过就不再测。 */
    const test = (list) => {
      const key = list.join(',')
      if (list.length === 0) return { ok: true, sha: state.base }
      if (cache.has(key)) return cache.get(key)
      const effective = builtKey === key ? list : build(list, false)
      const effKey = effective.join(',')
      if (effKey !== key && cache.has(effKey)) return cache.get(effKey)
      const sha = gitOut(cwd, ['rev-parse', 'HEAD'])
      if (
        git(cwd, ['diff', '--quiet', installedAt, 'HEAD', '--', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'], {
          allowFail: true,
        }).status !== 0 &&
        install
      ) {
        log(`lockfile 变了，跑 ${install} ...`)
        if (sh(cwd, install) !== 0) throw new Error(`${install} 失败`)
        installedAt = sha
      }
      // e2e：PR 改到的 spec，加 e2e/impact.json 按改动路径映射来的（#1555）；表读合出来的结果里的那份。
      const changed = git(cwd, ['diff', '--name-only', state.base, 'HEAD']).out.split('\n').filter(Boolean)
      const specs = git(cwd, ['ls-files', '--', 'e2e'])
        .out.split('\n')
        .filter((f) => /^e2e\/.+\.spec\.ts$/.test(f))
      let table = {}
      try {
        table = JSON.parse(readFileSync(join(cwd, 'e2e/impact.json'), 'utf8'))
      } catch {}
      const pick = selectE2e({ changed, table, specs })
      const e2e = pick.files
      const command =
        gate ??
        [DEFAULT_GATE, ...(e2e.length > 0 ? [`pnpm test:e2e ${e2e.join(' ')} ${e2eArgs}`.trim()] : [])].join(' && ')
      state.gateText = gate ? `自定义：${gate}` : command
      const n = state.runs.length + 1
      mkdirSync(logDir, { recursive: true })
      const logFile = join(logDir, `gate-${n}.log`)
      log(
        `第 ${n} 次门禁：${effective.map((p) => `#${p}`).join(' ')}（${effective.length} 个 PR，HEAD ${sha.slice(0, 8)}）...`,
      )
      const t = Date.now()
      const fd = openSync(logFile, 'w')
      let status
      try {
        status = sh(cwd, command, {
          stdio: ['ignore', fd, fd],
          env: { MERGE_BATCH_PRS: effective.join(' '), MERGE_BATCH_E2E_FILES: e2e.join(' ') },
        })
      } finally {
        closeSync(fd)
      }
      const sec = (Date.now() - t) / 1000
      const result = { ok: status === 0, sha }
      state.runs.push({
        n,
        prs: effective,
        ok: result.ok,
        sec,
        sha,
        e2e,
        own: pick.own,
        mapped: pick.mapped,
        matched: pick.matched,
        cut: pick.cut,
        log: logFile,
      })
      log(`  ${result.ok ? '绿' : '红'}，${fmtSec(sec)}${result.ok ? '' : `，日志 ${logFile}`}`)
      cache.set(key, result)
      cache.set(effKey, result)
      return result
    }

    state.merged = build(prs, true)
    let cand = state.merged
    let lo = 0 // cand 的前 lo 个已知是绿的
    for (;;) {
      const r = test(cand)
      if (r.ok) {
        state.green = cand
        state.greenSha = r.sha
        break
      }
      let hi = cand.length
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (test(cand.slice(0, mid)).ok) lo = mid
        else hi = mid
      }
      const culprit = cand[hi - 1]
      state.culprits.push(culprit)
      log(`PR #${culprit} 让门禁变红，去掉它再测。`)
      cand = cand.filter((p) => p !== culprit)
      lo = Math.min(lo, hi - 1)
    }
  } finally {
    git(cwd, ['merge', '--abort'], { allowFail: true })
    git(cwd, ['switch', '-q', '-f', orig === 'HEAD' ? '--detach' : orig, ...(orig === 'HEAD' ? [origSha] : [])], {
      allowFail: true,
    })
    git(cwd, ['branch', '-q', '-D', tmp], { allowFail: true })
    for (const ref of git(cwd, ['for-each-ref', '--format=%(refname)', refBase]).out.split('\n').filter(Boolean))
      git(cwd, ['update-ref', '-d', ref], { allowFail: true })
    if (
      installedAt !== origSha &&
      install &&
      git(cwd, ['diff', '--quiet', installedAt, 'HEAD', '--', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'], {
        allowFail: true,
      }).status !== 0
    ) {
      log(`切回 ${orig}，lockfile 不同，跑 ${install} 把依赖还原 ...`)
      sh(cwd, install)
    }
  }

  state.seconds = (Date.now() - t0) / 1000
  const report = renderReport(state, { id, startedAt, orig })
  mkdirSync(outDir, { recursive: true })
  const reportFile = join(outDir, `merge-batch-${id}.md`)
  writeFileSync(reportFile, report)
  return {
    ...state,
    reportFile,
    report,
    ok: state.culprits.length === 0 && state.skipped.length === 0 && state.green.length > 0,
  }
}

/** 报告里 e2e 一栏：分出 PR 改的和映射来的；改动面太大时写明退到了冒烟集。 */
function fmtE2e(r) {
  if (r.e2e.length === 0) return '—'
  const parts = []
  if (r.own.length > 0) parts.push(`PR 改的：${r.own.join(' ')}`)
  if (r.mapped.length > 0) parts.push(`映射来的：${r.mapped.join(' ')}`)
  if (r.cut.length > 0)
    parts.push(`命中 ${r.matched} 个，砍掉 ${r.cut.length} 个（${r.cut.join(' ')}），全量 e2e 交给 main 上的 CI`)
  return parts.join('；')
}

/** 能直接贴进 PR 评论的 Markdown。 */
export function renderReport(s, { id, startedAt, orig }) {
  const pr = (n) => `#${n}`
  const lines = [`## merge:batch ${id}`, '']
  lines.push(
    `- 基于 main \`${s.base.slice(0, 10)}\`，在 \`${orig}\` 所在的工作副本里跑；开始 ${startedAt}，共 ${fmtSec(s.seconds)}`,
  )
  lines.push(`- 给的 PR（合并顺序）：${s.prs.map(pr).join(' ')}`)
  lines.push(`- 门禁：\`${s.gateText || '（没有跑）'}\``, '')
  if (s.green.length > 0) {
    lines.push(`**可以合：${s.green.map(pr).join(' ')}**`)
    lines.push(`合出来的提交 \`${s.greenSha}\`，门禁在它上面跑绿（合并线程照它记门禁结果）。`)
  } else lines.push('**没有可以合的 PR。**')
  if (s.culprits.length > 0) lines.push('', `**让门禁变红：${s.culprits.map(pr).join(' ')}**（日志见下表）`)
  if (s.skipped.length > 0) {
    lines.push('', '**真冲突，没有进这次测试：**')
    for (const k of s.skipped)
      lines.push(`- ${pr(k.pr)}：${k.files.length > 0 ? k.files.map((f) => `\`${f}\``).join('、') : k.reason}`)
  }
  if (s.mechanical.length > 0) {
    lines.push('', '**机械解掉的冲突：**')
    for (const m of s.mechanical) lines.push(`- ${pr(m.pr)}：${m.notes.join('；')}`)
  }
  lines.push('', '| 次 | 合进来的 PR | e2e 文件 | 结果 | 用时 | 提交 |', '|---|---|---|---|---|---|')
  for (const r of s.runs)
    lines.push(
      `| ${r.n} | ${r.prs.map(pr).join(' ')} | ${fmtE2e(r)} | ${r.ok ? '绿' : '红'} | ${fmtSec(r.sec)} | \`${r.sha.slice(0, 8)}\` |`,
    )
  const total = s.runs.reduce((sum, r) => sum + r.sec, 0)
  lines.push('', `门禁共跑 ${s.runs.length} 次，合计 ${fmtSec(total)}。`)
  return `${lines.join('\n')}\n`
}

function main() {
  const prs = process.argv.slice(2).map((a) => Number(a.replace(/^#/, '')))
  if (prs.length === 0 || prs.some((n) => !Number.isInteger(n) || n <= 0)) {
    console.error('用法：pnpm merge:batch <PR号...>   例：pnpm merge:batch 1301 1305 1310')
    process.exit(2)
  }
  const cwd = process.cwd()
  const r = mergeBatch({
    cwd,
    prs,
    gate: process.env.MERGE_BATCH_GATE,
    e2eArgs: process.env.MERGE_BATCH_E2E_ARGS,
    install: process.env.MERGE_BATCH_INSTALL,
    extract: process.env.MERGE_MAIN_EXTRACT ?? process.env.MERGE_BATCH_EXTRACT,
    outDir: process.env.MERGE_BATCH_OUT,
    log: (s) => console.log(s),
  })
  console.log(`\n${r.report}\n报告：${r.reportFile}`)
  process.exit(r.ok ? 0 : 1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
