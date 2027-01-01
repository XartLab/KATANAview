// SPDX-License-Identifier: AGPL-3.0-only
// pnpm shot 的 Playwright 执行入口：按 SHOT_PLAN 指定的面板、状态与虚拟时间截屏并写出 manifest.json。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { runDeterministicShot } from './deterministic'
import { shotSlug, type ShotPlan } from './plan'

test('可复现面板截图', async ({ browser }) => {
  const planPath = process.env.SHOT_PLAN
  if (!planPath) {
    throw new Error('缺少环境变量 SHOT_PLAN。[FIX] 请通过 pnpm shot --panel=<面板种类> 调用本脚本。')
  }
  const plan = JSON.parse(readFileSync(planPath, 'utf8')) as ShotPlan
  const outDir = resolve(plan.outDir)
  mkdirSync(outDir, { recursive: true })

  const { captures, check } = await runDeterministicShot(browser, plan)
  const slug = shotSlug(plan)
  const files: string[] = []
  for (const capture of captures) {
    const file = join(outDir, `${slug}-run${capture.run}.png`)
    writeFileSync(file, capture.bytes)
    files.push(file)
  }
  const canonical = join(outDir, `${slug}.png`)
  if (captures[0]) writeFileSync(canonical, captures[0].bytes)

  const manifest = {
    panel: plan.panel,
    kind: plan.kind,
    tool: plan.tool,
    state: plan.state,
    time: plan.time,
    timeIso: new Date(plan.time).toISOString(),
    advanceMs: plan.advanceMs,
    width: plan.width,
    height: plan.height,
    dpr: plan.dpr,
    repeat: plan.repeat,
    verifyIdentical: plan.verifyIdentical,
    identical: check ? check.ok : null,
    sha256: captures[0]?.sha256 ?? null,
    hashes: captures.map((item) => item.sha256),
    byteLengths: captures.map((item) => item.byteLength),
    canonicalFile: canonical,
    files,
    message: check?.message ?? `已完成 ${captures.length} 次截图（${canonical}）。`,
  }
  writeFileSync(
    join(outDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}
`,
  )

  if (check) {
    expect(check.ok, check.message).toBe(true)
  }
})
