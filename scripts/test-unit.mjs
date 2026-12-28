// SPDX-License-Identifier: AGPL-3.0-only
// 全量单测（`pnpm test` 的单测这一步）：跑一遍，红的文件单独再跑一遍，仍红才算红。
// 机器挤的时候总有几条超时，每次不是同一条；整套重来要二十多分钟，单独重跑只要几十秒。
// 只在红的文件不多时重跑：红一大片是真坏了。重跑整个文件，不挑用例；跑过的偶发文件都列出来，不藏。
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 红的文件多于这个数就不重跑。 */
export const RERUN_LIMIT = 6

/**
 * 看第一遍的结果定下一步。报告读不到、没有红文件却退出非零（进程崩了、用例外抛错）、红得太多，都直接算红。
 * @param {number} status 第一遍的退出码
 * @param {{ testResults?: { name: string, status: string }[] } | null} report vitest 的 json 报告
 * @returns {{ kind: 'green' } | { kind: 'red', why: string } | { kind: 'rerun', files: string[] }}
 */
export function nextStep(status, report) {
  if (status === 0) return { kind: 'green' }
  if (!report?.testResults) return { kind: 'red', why: '没拿到结果报告' }
  const files = [...new Set(report.testResults.filter((r) => r.status === 'failed').map((r) => r.name))].sort()
  if (files.length === 0) return { kind: 'red', why: '没有红的文件，但测试进程退出不正常' }
  if (files.length > RERUN_LIMIT)
    return { kind: 'red', why: `红了 ${files.length} 个文件，超过 ${RERUN_LIMIT} 个不重跑` }
  return { kind: 'rerun', files }
}

function vitest(args) {
  const r = spawnSync('vp', ['test', 'run', ...args], { stdio: 'inherit', shell: process.platform === 'win32' })
  return r.status ?? 1
}

function main() {
  const dir = mkdtempSync(join(tmpdir(), 'kv-unit-'))
  try {
    const out = join(dir, 'report.json')
    // 命令行给了 reporter 就不看配置里的，CI 那份 JUnit 要在这里一起写上。
    const junit = process.env.CI ? ['--reporter=junit', '--outputFile.junit=junit-reports/junit-unit.xml'] : []
    const status = vitest(['--reporter=default', '--reporter=json', `--outputFile.json=${out}`, ...junit])
    let report = null
    try {
      report = JSON.parse(readFileSync(out, 'utf8'))
    } catch {
      // 读不到按红处理，见 nextStep
    }
    const step = nextStep(status, report)
    if (step.kind === 'green') return 0
    if (step.kind === 'red') {
      console.error(`单测红：${step.why}`)
      return status
    }
    const files = step.files.map((file) => relative(process.cwd(), file).replaceAll('\\', '/'))
    console.error(`单测红了 ${files.length} 个文件，逐个单独重跑：\n${files.map((f) => `  ${f}`).join('\n')}`)
    const still = files.filter((file) => vitest(['--reporter=default', file]) !== 0)
    if (still.length > 0) {
      console.error(`单独重跑仍红：\n${still.map((f) => `  ${f}`).join('\n')}`)
      return 1
    }
    console.error(`偶发（整套里红、单独跑绿）：\n${files.map((f) => `  ${f}`).join('\n')}`)
    return 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main())
