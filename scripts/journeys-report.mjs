// SPDX-License-Identifier: AGPL-3.0-only
// 流程测试的完整度报告（#814）：读 Playwright 的 JSON 结果，每条流程一行：通过 / 卡在第 k 步 / 回退 / 没有测试，
// 加上挡路的 issue；最后一行「完整度 n/12」。流程清单取自 docs/product/journeys.md 的流程表（`| J01 | 名字 | …`）。
// 用法：node scripts/journeys-report.mjs test-results/journeys.json [docs/product/journeys.md]
// 只认面板配置里 e2e/journeys/jNN-*.spec.ts 的用例；同一条流程在几个项目里跑过，取最差的那个。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 流程表里的流程：[{ id: 'J01', name: '…' }]。 */
export function readJourneys(markdown) {
  return [...markdown.matchAll(/^\| (J\d{2}) \| ([^|]+?) \|/gm)].map(([, id, name]) => ({ id, name }))
}

function* specsOf(suite) {
  for (const spec of suite.specs ?? []) yield { file: spec.file ?? suite.file ?? '', spec }
  for (const child of suite.suites ?? []) yield* specsOf(child)
}

const RANK = { pass: 0, stuck: 1, untested: 2, fail: 3 }

/** 一条流程的结果：{ state: 'pass' | 'stuck' | 'fail' | 'untested', step?, issues: [] }。 */
export function summarize(report, journeys) {
  const out = new Map(journeys.map((j) => [j.id, { state: 'untested', step: '', issues: [] }]))
  for (const suite of report.suites ?? []) {
    for (const { file, spec } of specsOf(suite)) {
      const match = /(?:^|\/)journeys\/j(\d{2})-[^/]*\.spec\.ts$/.exec(file)
      if (!match || !out.has(`J${match[1]}`)) continue
      const id = `J${match[1]}`
      for (const test of spec.tests ?? []) {
        const fixme = (test.annotations ?? []).some((a) => a.type === 'fixme')
        let next
        if (fixme) {
          const step = /第\s*(\d+)\s*步/.exec(spec.title)?.[1]
          next = {
            state: 'stuck',
            step: step ? `第 ${step} 步` : spec.title,
            issues: [...spec.title.matchAll(/#(\d+)/g)].map((m) => `#${m[1]}`),
          }
        } else {
          const result = test.results?.at(-1)
          const passed = test.status === 'expected' || test.status === 'flaky'
          if (passed) next = { state: 'pass', step: '', issues: [] }
          else {
            const failed = (result?.steps ?? []).find((s) => s.error)
            next = { state: 'fail', step: failed?.title ?? '（没进到任何一步）', issues: [] }
          }
        }
        const prev = out.get(id)
        // 主用例通过、另有 fixme 的，算卡住；主用例挂了的，算回退。没测过的先被任何结果覆盖。
        if (prev.state === 'untested' || RANK[next.state] > RANK[prev.state]) out.set(id, next)
      }
    }
  }
  return out
}

const LABEL = { pass: '通过', stuck: '卡住', fail: '回退（没过）', untested: '没有测试' }

/** Markdown 表，最后一行是完整度。 */
export function render(report, journeys) {
  const results = summarize(report, journeys)
  const lines = ['| 流程 | 状态 | 停在 | 挡路的 issue |', '|---|---|---|---|']
  for (const { id, name } of journeys) {
    const r = results.get(id)
    lines.push(`| ${id} ${name} | ${LABEL[r.state]} | ${r.step || '—'} | ${r.issues.join('、') || '—'} |`)
  }
  const passed = [...results.values()].filter((r) => r.state === 'pass').length
  lines.push('', `完整度 ${passed}/${journeys.length}`)
  return lines.join('\n')
}

function main() {
  const [json, doc = 'docs/product/journeys.md'] = process.argv.slice(2)
  if (!json) {
    console.error('用法：node scripts/journeys-report.mjs <playwright 的 JSON 结果> [流程文档]')
    process.exit(2)
  }
  const report = JSON.parse(readFileSync(json, 'utf8'))
  console.log(render(report, readJourneys(readFileSync(doc, 'utf8'))))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
