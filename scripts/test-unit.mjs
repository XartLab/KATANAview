// SPDX-License-Identifier: AGPL-3.0-only
// 全量单测（`pnpm test` 的单测这一步）：跑一遍，红的文件单独再跑一遍，仍红才算红。
// 机器挤的时候总有几条超时，每次不是同一条，整套重来又会换几条红。
// 只放过一种情况：首轮是正常跑完的，红的都落在用例或分组上，单独重跑时原来红的那几条真的跑了并且过了。
// 进程崩了、有没归到用例的异常、报告读不到、重跑时被跳过，都算红。偶发的文件都列出来，不藏。
import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * 红的文件多于这个数就不重跑。按机器人每条命令 3600 秒的上限算：2026-12-28 #2638 那轮从装依赖到单测结束约
 * 810 秒，挤的时候最慢的文件（report-queue.test.ts）253 秒；6 个都这么慢是 1520 秒，合计约 2330 秒，还留三成余量。
 */
export const RERUN_LIMIT = 6

/**
 * @typedef {{ path: string[], state: string }} TestRow
 * @typedef {{ file: string, project: string, failed: boolean, brokenSuites: string[][], tests: TestRow[] }} FileRow
 * @typedef {{ reason: string, unhandled: number, files: FileRow[] }} Report
 */

/**
 * 看第一遍的结果定下一步。
 * @param {number | null} status 退出码；被信号杀掉是 null
 * @param {Report | null} report
 * @returns {{ kind: 'green' } | { kind: 'red', why: string } | { kind: 'rerun', files: string[] }}
 */
export function nextStep(status, report) {
  if (!report) return { kind: 'red', why: `没拿到结果报告（退出码 ${status}）` }
  if (report.unhandled > 0) return { kind: 'red', why: `有 ${report.unhandled} 个没归到用例的异常` }
  const files = [...new Set(report.files.filter((row) => row.failed).map((row) => row.file))].sort()
  if (status === 0 && report.reason === 'passed' && files.length === 0) return { kind: 'green' }
  if (status !== 1 || report.reason !== 'failed' || files.length === 0)
    return { kind: 'red', why: `没正常跑完（退出码 ${status}，结局 ${report.reason}）` }
  if (files.length > RERUN_LIMIT)
    return { kind: 'red', why: `红了 ${files.length} 个文件，超过 ${RERUN_LIMIT} 个不重跑` }
  return { kind: 'rerun', files }
}

/**
 * 单独重跑后还有哪几条没过。用例按从外到里的分组路径认：第一遍收集到的一条都不能少，原来红的每一条都要真的跑过；
 * 分组或文件级钩子挂了的，里面每一条都要跑过。红的那条有同名的，认不出是哪条，也算红。
 * @param {string} file
 * @param {Report} first
 * @param {number | null} status
 * @param {Report | null} again
 * @returns {string[]} 空的才算过
 */
export function stillRed(file, first, status, again) {
  if (nextStep(status, again).kind !== 'green') return ['单独重跑没过']
  const left = []
  const key = (path) => JSON.stringify(path)
  const title = (path) => path.join(' > ') || '整个文件'
  for (const before of first.files.filter((row) => row.file === file)) {
    const after = again.files.find((row) => row.file === file && row.project === before.project)?.tests ?? []
    const same = (rows, path) => rows.filter((test) => key(test.path) === key(path))
    for (const { path } of before.tests)
      if (same(after, path).length < same(before.tests, path).length) left.push(`${title(path)}（重跑时少了）`)
    if (!before.failed) continue
    const must = before.tests.filter((test) => test.state === 'failed').map((test) => test.path)
    for (const suite of before.brokenSuites) {
      const members = after.filter((test) => suite.every((name, depth) => test.path[depth] === name))
      if (members.length === 0) left.push(`${title(suite)}（重跑时里面没有用例）`)
      must.push(...members.map((test) => test.path))
    }
    if (must.length === 0 && left.length === 0) left.push('找不到原来红的是哪条')
    for (const path of must) {
      const rows = same(after, path)
      if (rows.length > 1) left.push(`${title(path)}（有同名的，认不出是哪条）`)
      else if (rows[0] && rows[0].state !== 'passed') left.push(`${title(path)}（重跑时没跑或没过）`)
    }
  }
  return [...new Set(left)]
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// 每次运行一个目录：同一个工作树里同时跑两份时，不会读到对方的报告。
const cache = join(root, 'node_modules', '.cache', 'test-unit', String(process.pid))

/** 直接用 node 跑 vite-plus 的入口、参数按数组传：经 shell 拼命令时，带空格的路径会被拆成别的参数。 */
function run(args, reportFile, stdio) {
  rmSync(reportFile, { force: true })
  const r = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules', 'vite-plus', 'bin', 'vp'),
      'test',
      'run',
      '--reporter=default',
      `--reporter=${join(root, 'scripts', 'test-unit-reporter.mjs')}`,
      ...args,
    ],
    { cwd: process.cwd(), stdio, env: { ...process.env, KV_UNIT_REPORT: reportFile } },
  )
  let report = null
  try {
    report = JSON.parse(readFileSync(reportFile, 'utf8'))
  } catch {
    // 读不到按红处理，见 nextStep
  }
  return { status: r.status, report }
}

const list = (lines) => lines.map((line) => `  ${line}`).join('\n')

function main(extra) {
  rmSync(cache, { recursive: true, force: true })
  mkdirSync(cache, { recursive: true })
  const log = join(cache, 'first.log')
  // 命令行给了 reporter 就不看配置里的，CI 那份 JUnit 在这里点名（路径用配置里的）。它记的是第一遍的结果。
  const junit = process.env.CI ? ['--reporter=junit', '--outputFile.junit=junit-reports/junit-unit.xml'] : []
  // 不在终端里（机器人、CI）时第一遍的输出先存文件：机器人按输出里的失败字样判红，重跑绿了不该被第一遍的字样挡住。
  const live = process.stdout.isTTY === true
  const fd = live ? null : openSync(log, 'w')
  if (!live) console.log(`单测开跑，第一遍的输出在 ${log}`)
  const first = run([...junit, ...extra], join(cache, 'first.json'), live ? 'inherit' : ['ignore', fd, fd])
  if (fd !== null) closeSync(fd)
  const dump = () => {
    if (!live) process.stdout.write(readFileSync(log))
  }

  const step = nextStep(first.status, first.report)
  if (step.kind === 'green') {
    dump()
    rmSync(cache, { recursive: true, force: true })
    return 0
  }
  if (step.kind === 'red') {
    dump()
    console.error(`单测红：${step.why}`)
    return first.status || 1
  }

  const short = (file) => relative(process.cwd(), file).replaceAll('\\', '/')
  console.log(`第一遍红了 ${step.files.length} 个文件，逐个单独重跑：\n${list(step.files.map(short))}`)
  const recovered = []
  for (const file of step.files) {
    const again = run([file.replaceAll('\\', '/')], join(cache, 'again.json'), 'inherit')
    const left = stillRed(file, first.report, again.status, again.report)
    if (left.length > 0) {
      dump()
      if (recovered.length > 0) console.error(`重跑过了的：\n${list(recovered)}`)
      console.error(`单测红，单独重跑仍红：${short(file)}\n${list(left)}`)
      return 1
    }
    recovered.push(short(file))
  }
  console.log(`偶发（整套里红、单独跑过了）：\n${list(recovered)}`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2))
