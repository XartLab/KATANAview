// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检：把目录里每个面板在三种大小下打开，再喂最坏情况的数据，量出能自动认的毛病，写成一份清单。
// 用法：pnpm sweep:panels [面板…]。只记问题不判红：清单是给人和代理分活用的，不是门禁。
import { appendFileSync, readFileSync } from 'node:fs'
import { test, type Page } from '@playwright/test'
import { openPanel, SIM1 } from '../support'
import { runA11yTree } from './a11y-tree'
import { runReconnect, runSlow, runThemes } from './env'
import { runInterruptCheck } from './interrupt-check'
import { runKeyboardWalk } from './keyboard-walk'
import { audit, bareEmpty, deadButtons, locate, measure, watchShift, type Finding, type Moved } from './measure'
import { installOwner, panelInventory } from './owner'
import { runStyleCost } from './style-cost'
import { runDelayedSkeletonAndLayoutShift } from './skeleton-layout-shift'
import { isCheckEnabled, parseEnabledChecks, type CheckMetric } from './sweep-safety'
import { runVisualQualityCheck } from './visual-quality'
import { installWorst, WORST } from './worst-data'

type Item = { kind: string; tool: string | null; name: string; markets: string[] | null }

const items: Item[] = process.env.SWEEP_ITEMS ? JSON.parse(readFileSync(process.env.SWEEP_ITEMS, 'utf8')) : []
const out = process.env.SWEEP_OUT ?? 'sweep.jsonl'
const metricsOut = process.env.SWEEP_METRICS ?? ''
const inventoryOut = process.env.SWEEP_INVENTORY ?? ''
const axe = process.env.SWEEP_AXE
const enabledChecks = parseEnabledChecks(process.env.SWEEP_CHECKS)
const skipWorst = process.env.SWEEP_SKIP_WORST === '1'
const DEFAULT_SIZES = [
  { width: 320, height: 300 },
  { width: 520, height: 420 },
  { width: 980, height: 640 },
]
const SIZES = (() => {
  const raw = (process.env.SWEEP_SIZES ?? '').trim()
  if (!raw) return DEFAULT_SIZES
  const parsed = raw
    .split(',')
    .map((part) => /^(\d+)x(\d+)$/.exec(part.trim()))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ width: Number(m[1]), height: Number(m[2]) }))
  return parsed.length ? parsed : DEFAULT_SIZES
})()
/** A 股夹具的数据停在这一晚（跟 ashare-*.spec.ts 的 EVENING 同一个时刻）。 */
const EVENING = Date.parse('2026-09-30T12:00:00Z')

test.describe.configure({ mode: 'parallel' })

const pause = (page: Page, ms: number) => page.evaluate((t) => new Promise((done) => setTimeout(done, t)), ms)

for (const item of items) {
  const id = item.tool ? `${item.kind}:${item.tool}` : item.kind
  const ashare = item.markets?.includes('cn') ?? false
  const shot = (page: Page, name: string) =>
    process.env.SWEEP_SHOTS
      ? page.screenshot({ path: `${process.env.SWEEP_SHOTS}/${id.replace(':', '_')}-${name}.png` })
      : undefined
  const open = async (page: Page, { width, height }: { width: number; height: number }) => {
    await page.setViewportSize({ width: width + 40, height: height + 80 })
    await openPanel(page, {
      kind: item.kind,
      symbol: ashare ? null : SIM1,
      width,
      height,
      toolbar: true,
      ...(ashare ? { time: EVENING } : {}),
      settings: item.tool ? { tool: item.tool } : {},
    })
  }
  test(id, async ({ page, context }) => {
    test.setTimeout(240_000)
    const started = Date.now()
    const all: (Finding & { size: string })[] = []
    const metrics: CheckMetric[] = []
    let size = ''
    const listen = (target: Page, prefix = '') => {
      target.on('pageerror', (error) =>
        all.push({ rule: `${prefix}page-error`, what: error.message.slice(0, 200), where: '', text: '', size }),
      )
      target.on('console', (m) => {
        // 测试台没有应用外壳的那几个地址，404 不是产品的毛病。
        if (m.type() === 'error' && !m.location().url.includes('/__katana/'))
          all.push({
            rule: `${prefix}console-error`,
            what: m.text().slice(0, 200),
            where: m.location().url.slice(-60),
            text: '',
            size,
          })
      })
    }
    // 没测到走检查覆盖那条路判红，不混进毛病清单。
    const note = (found: Finding[]) =>
      all.push(...found.filter((f) => !f.rule.endsWith('not-measured')).map((f) => ({ ...f, size })))
    const seen = { comps: new Set<string>(), classes: new Set<string>(), blank: [] as string[], opened: 0 }
    const recordMetric = (metric: Omit<CheckMetric, 'panel' | 'size'>) => metrics.push({ panel: id, size, ...metric })
    const recordEnv = (check: string, findings: Finding[], checked: number) =>
      recordMetric({
        check,
        status: checked === 0 ? 'not-measured' : findings.length ? 'failed' : 'ok',
        checked,
        failedCount: findings.length,
        notMeasuredCount: checked === 0 ? 1 : 0,
      })
    const noOpen = (error: unknown) =>
      note([{ rule: 'no-open', what: String(error).split('\n')[0].slice(0, 200), where: '', text: '' }])
    listen(page)
    await context.addInitScript(installOwner)
    await page.addInitScript(watchShift)
    const runInteractiveSize = SIZES.some((s) => s.width === 520) ? 520 : SIZES[0].width
    for (const at of SIZES) {
      size = `${at.width}x${at.height}`
      try {
        await open(page, at)
      } catch (error) {
        noOpen(error)
        continue
      }
      // 6 秒：测试台的数据几百毫秒就到，等到这时还在转圈就算卡住。
      await pause(page, 6000)
      const inventory = await page.evaluate(panelInventory)
      seen.opened += 1
      for (const name of inventory.comps) seen.comps.add(name)
      for (const name of inventory.classes) seen.classes.add(name)
      // 白屏上什么毛病都量不出来：记成没测到，后面的检查不跑。
      if (inventory.blank) {
        seen.blank.push(size)
        await shot(page, size)
        continue
      }
      if (isCheckEnabled(enabledChecks, 'measure')) {
        const measured = await page.evaluate(measure)
        note(measured)
        recordMetric({
          check: 'measure',
          status: measured.length > 0 ? 'failed' : 'ok',
          checked: 1,
          failedCount: measured.length,
          notMeasuredCount: 0,
        })
      }
      if (isCheckEnabled(enabledChecks, 'axe')) {
        const { findings, checked } = await audit(page, axe)
        note(findings)
        recordMetric({
          check: 'axe',
          status: checked === 0 ? 'not-measured' : findings.length ? 'failed' : 'ok',
          checked,
          failedCount: findings.length,
          notMeasuredCount: checked === 0 ? 1 : 0,
        })
      }
      if (isCheckEnabled(enabledChecks, 'layout-shift')) {
        const shifts = await page.evaluate(() => (window as unknown as { sweepShifts: Moved[] }).sweepShifts)
        note(
          shifts.map((s) => ({
            rule: 'layout-shift',
            what: `打开后自己挪了位置（${s.value.toFixed(2)}）`,
            where: s.where,
            text: s.text,
            owner: s.owner,
          })),
        )
        recordMetric({
          check: 'layout-shift',
          status: shifts.length ? 'failed' : 'ok',
          checked: 1,
          failedCount: shifts.length,
          notMeasuredCount: 0,
        })
      }
      // 截图要在点按钮之前：点过以后面板可能已经切到别的视图。520 点完重开，下一种大小从头来。
      await shot(page, size)
      if (at.width === runInteractiveSize) {
        if (isCheckEnabled(enabledChecks, 'themes')) {
          // 默认主题由 axe 查；另外两个主题（src/styles/appearance.ts 的 THEMES）在这里查。
          const { findings, checked } = await runThemes(page, ['graphite', 'paper'])
          note(findings)
          recordEnv('themes', findings, checked)
        }
        if (isCheckEnabled(enabledChecks, 'keyboard-walk')) {
          const kb = await runKeyboardWalk(page, { within: '#pane' })
          note(await locate(page, kb.findings))
          recordMetric({
            check: kb.check,
            status: kb.status,
            checked: kb.checked,
            failedCount: kb.failedCount,
            notMeasuredCount: kb.notMeasuredCount,
            note: kb.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'a11y-tree')) {
          const a11y = await runA11yTree(page, { within: '#pane' })
          note(await locate(page, a11y.findings))
          for (const summary of [a11y.accessibleName, a11y.roleMatch]) {
            recordMetric({
              check: summary.check,
              status: summary.status,
              checked: summary.checked,
              failedCount: summary.failedCount,
              notMeasuredCount: summary.notMeasuredCount,
              note: summary.note,
            })
          }
        }
        if (isCheckEnabled(enabledChecks, 'interrupt')) {
          const intr = await runInterruptCheck(page, { within: '#pane' })
          note(intr.findings)
          recordMetric({
            check: intr.check,
            status: intr.status,
            checked: intr.checked,
            failedCount: intr.failedCount,
            notMeasuredCount: intr.notMeasuredCount,
            note: intr.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'visual-quality')) {
          const vq = await runVisualQualityCheck(page, 'panel')
          note(vq.findings)
          recordMetric({
            check: 'visual-quality',
            status: vq.findings.length ? 'failed' : 'ok',
            checked: 1,
            failedCount: vq.findings.length,
            notMeasuredCount: 0,
          })
        }
        if (isCheckEnabled(enabledChecks, 'style-cost')) {
          const sc = await runStyleCost(page, { within: '#pane' })
          note(sc.summary.findings)
          recordMetric({
            check: sc.summary.check,
            status: sc.summary.status,
            checked: sc.summary.checked,
            failedCount: sc.summary.failedCount,
            notMeasuredCount: sc.summary.notMeasuredCount,
            note: sc.summary.note,
          })
        }
        if (isCheckEnabled(enabledChecks, 'dead-buttons')) {
          const db = await deadButtons(page)
          note(db.findings)
          recordMetric({
            check: 'dead-buttons',
            status: db.checked === 0 ? 'not-measured' : db.findings.length > 0 ? 'failed' : 'ok',
            checked: db.checked,
            failedCount: db.findings.length,
            notMeasuredCount: db.checked === 0 ? 1 : 0,
            note: db.skippedUnsafe > 0 ? `skipped ${db.skippedUnsafe} unsafe trade controls` : undefined,
          })
        }
      }
    }
    // 慢网和断线各开一页，不带前面的状态。
    for (const [check, run] of [
      ['slow', runSlow],
      ['reconnect', runReconnect],
    ] as const) {
      if (!isCheckEnabled(enabledChecks, check)) continue
      const fresh = await context.newPage()
      listen(fresh, `${check}-`)
      const at = SIZES.find((s) => s.width === runInteractiveSize) ?? SIZES[0]
      size = `${check}-${at.width}x${at.height}`
      try {
        const { findings: raw, checked } = await run(fresh, () => open(fresh, at))
        // 规则名带上是在什么环境下量到的，跟正常打开时的分开记。
        const findings = raw.map((f) => ({ ...f, rule: `${check}-${f.rule}` }))
        note(findings)
        recordEnv(check, findings, checked)
        if (findings.length) await shot(fresh, size)
      } catch (error) {
        noOpen(error)
      } finally {
        await fresh.close()
      }
    }
    // 冷加载延迟数据检查（骨架对齐 + 延迟数据布局跳动）：另开一页保证无缓存与干净观察器。
    const runSkeleton = isCheckEnabled(enabledChecks, 'skeleton-match')
    const runDelayedShift = isCheckEnabled(enabledChecks, 'delayed-layout-shift')
    if (runSkeleton || runDelayedShift) {
      const cold = await context.newPage()
      listen(cold)
      const coldAt = SIZES.find((s) => s.width === runInteractiveSize) ?? SIZES[0]
      size = `delayed-${coldAt.width}x${coldAt.height}`
      try {
        const res = await runDelayedSkeletonAndLayoutShift(cold, {
          navigate: () => open(cold, coldAt),
          within: '#pane',
        })
        if (runSkeleton) {
          note(await locate(cold, res.skeletonMatch.findings))
          recordMetric({
            check: res.skeletonMatch.check,
            status: res.skeletonMatch.status,
            checked: res.skeletonMatch.checked,
            failedCount: res.skeletonMatch.failedCount,
            notMeasuredCount: res.skeletonMatch.notMeasuredCount,
            note: res.skeletonMatch.note,
          })
        }
        if (runDelayedShift) {
          note(await locate(cold, res.layoutShift.findings))
          recordMetric({
            check: res.layoutShift.check,
            status: res.layoutShift.status,
            checked: res.layoutShift.checked,
            failedCount: res.layoutShift.failedCount,
            notMeasuredCount: res.layoutShift.notMeasuredCount,
            note: res.layoutShift.note,
          })
        }
      } catch (error) {
        noOpen(error)
      } finally {
        await cold.close()
      }
    }
    // 最坏情况的数据另开一页，不带前面的状态。没换到东西的不记。
    if (!skipWorst && isCheckEnabled(enabledChecks, 'measure')) {
      for (const mode of WORST) {
        const worst = await context.newPage()
        listen(worst)
        await worst.addInitScript(installWorst, mode)
        size = `${mode}-320x300`
        try {
          await open(worst, SIZES[0])
          await pause(worst, 4000)
          const tables = await worst.evaluate(() => (window as unknown as { sweepTables: number }).sweepTables)
          recordMetric({
            check: `worst-${mode}`,
            status: tables === 0 ? 'not-measured' : 'ok',
            checked: tables,
            failedCount: 0,
            notMeasuredCount: tables === 0 ? 1 : 0,
          })
          if (tables === 0) continue
          note((await worst.evaluate(measure)).filter((f) => f.rule !== 'wordy'))
          if (mode === 'empty') note(await locate(worst, await worst.evaluate(bareEmpty)))
          await shot(worst, size)
        } catch (error) {
          noOpen(error)
        } finally {
          await worst.close()
        }
      }
    }
    // 同一处毛病在几种大小下都有就并成一条，记下是哪几种大小。
    const merged = new Map<string, Finding & { sizes: string[]; count: number }>()
    for (const { size: at, ...f } of all) {
      const key = `${f.rule}|${f.where.replace(/\d+/g, '#')}|${f.rule.startsWith('axe') ? '' : f.text.replace(/[\d.,%+-]+/g, '#')}`
      const old = merged.get(key)
      if (!old) merged.set(key, { ...f, sizes: [at], count: 1 })
      else {
        old.count++
        if (!old.sizes.includes(at)) old.sizes.push(at)
      }
    }
    appendFileSync(
      out,
      [...merged.values()].map((f) => JSON.stringify({ panel: id, name: item.name, ...f })).join('\n') +
        (merged.size ? '\n' : ''),
    )
    if (inventoryOut)
      appendFileSync(
        inventoryOut,
        `${JSON.stringify({ panel: id, comps: [...seen.comps], classes: [...seen.classes], blank: seen.blank, opened: seen.opened, ms: Date.now() - started })}\n`,
      )
    if (metricsOut && metrics.length > 0) {
      appendFileSync(metricsOut, `${metrics.map((m) => JSON.stringify(m)).join('\n')}\n`)
    }
  })
}
