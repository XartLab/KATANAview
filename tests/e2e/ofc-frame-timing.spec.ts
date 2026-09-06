// ofc-frame-timing.spec.ts —— CERE-375：GPU vs Canvas2D 帧时间对照，含噪声底。
//
// 为什么必须在浏览器里量：只有真实浏览器有 WebGPU。draw-census 在 node 里统计的是调用**次数**，
// 而 fillText 的单次成本远高于 fillRect，次数低估了文字在帧预算里的权重。本用例补的是耗时。
//
// 两条臂：
//   gpu   —— 原样加载，navigator.gpu 存在，引擎走 GpuBackend
//   cpu   —— addInitScript 抹掉 navigator.gpu，走引擎真实的能力探测回退路径，不是给引擎塞开关
//
// 噪声底：同一条臂、同一台机器连跑两轮，取各场景 p50 的相对偏差最大值。
// 低于噪声底的差异不算收益——这条写进报告，避免把抖动说成加速。
//
// 产物：docs/rendering/frame-timing.md / frame-timing.json，scenario id 与
// docs/rendering/draw-census.json 一一对应，可联表。

import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

type BenchResult = {
  scenarioId: string
  panels: number
  gpuAvailable: boolean
  backendKind: 'gpu' | 'canvas2d'
  gpuTimedFrames: number
  flushesPerFrame: number | null
  compositesPerFrame: number | null
  flushReasonsPerFrame: Record<string, number> | null
  viewport: string
  barWidth: number
  frames: number
  cpuP50: number
  cpuP95: number
  cpuP99: number
  gpuP50: number | null
  fps: number
  droppedFrames: number
}

type Arm = 'gpu' | 'cpu'
type Run = { arm: Arm; round: number; results: BenchResult[] }

const FRAMES = 150
const WARMUP = 40

// Playwright 以仓库根为工作目录运行；这里不能用 import.meta（其 CJS 加载器不支持）
const OUT_DIR = resolve(process.cwd(), 'docs/rendering')

/** 面板数扫描：工作区容器上限 42，单面板成本要乘以同屏面板数才是真实帧预算 */
const PANEL_COUNTS = [1, 2, 4, 6, 12] as const
const PANEL_SCEN = 'blocks-lod-dense'

async function collectPanels(page: Page): Promise<BenchResult[]> {
  await page.goto('/lab/ofc-bench')
  await expect(page.getByTestId('bench-status')).toHaveText('ready', { timeout: 60_000 })
  const out: BenchResult[] = []
  for (const n of PANEL_COUNTS) {
    const r = await page.evaluate(
      ([scenarioId, frames, warmup, panels]) =>
        window.__ofcBench!.run(scenarioId as string, frames as number, warmup as number, panels as number),
      [PANEL_SCEN, 80, 25, n] as const,
    )
    out.push(r as BenchResult)
  }
  return out
}

async function collect(page: Page): Promise<BenchResult[]> {
  await page.goto('/lab/ofc-bench')
  await expect(page.getByTestId('bench-status')).toHaveText('ready', { timeout: 60_000 })
  const ids = await page.evaluate(() => window.__ofcBench!.scenarios)
  const out: BenchResult[] = []
  for (const id of ids) {
    const r = await page.evaluate(
      ([scenarioId, frames, warmup]) => window.__ofcBench!.run(scenarioId as string, frames as number, warmup as number),
      [id, FRAMES, WARMUP] as const,
    )
    out.push(r as BenchResult)
  }
  return out
}

function fmt(v: number | null, digits = 3): string {
  return v === null ? '—' : v.toFixed(digits)
}

/** 同一条臂两轮之间各场景 p50 的最大相对偏差，作为噪声底 */
function noiseFloor(a: BenchResult[], b: BenchResult[]): { max: number; perScenario: Record<string, number> } {
  const perScenario: Record<string, number> = {}
  let max = 0
  for (const x of a) {
    const y = b.find((r) => r.scenarioId === x.scenarioId)
    if (!y) continue
    const base = Math.max(x.cpuP50, y.cpuP50)
    const dev = base > 0 ? Math.abs(x.cpuP50 - y.cpuP50) / base : 0
    perScenario[x.scenarioId] = dev
    if (dev > max) max = dev
  }
  return { max, perScenario }
}

test.describe('OFC 帧时间：GPU vs Canvas2D', () => {
  test('面板数扫描——同屏 N 个面板的帧预算', async ({ browser }) => {
    test.setTimeout(15 * 60_000)

    const gpuCtx = await browser.newContext()
    const gpuPage = await gpuCtx.newPage()
    await gpuPage.goto('/lab/ofc-bench')
    const hasWebGPU = await gpuPage.evaluate(() => 'gpu' in navigator)
    test.skip(!hasWebGPU, 'WebGPU 不可用；面板扫描的 GPU 臂无法采集，跳过而不是假绿。')
    const gpuRows = await collectPanels(gpuPage)
    await gpuCtx.close()

    const cpuCtx = await browser.newContext()
    await cpuCtx.addInitScript(() => {
      try {
        delete (Navigator.prototype as unknown as Record<string, unknown>).gpu
      } catch {
        // 删不掉的环境由下面的断言暴露
      }
    })
    const cpuPage = await cpuCtx.newPage()
    await cpuPage.goto('/lab/ofc-bench')
    await expect(cpuPage.getByTestId('bench-webgpu')).toHaveText('webgpu:no')
    const cpuRows = await collectPanels(cpuPage)
    await cpuCtx.close()

    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(
      resolve(OUT_DIR, 'panel-scaling.json'),
      `${JSON.stringify({ generatedBy: 'tests/e2e/ofc-frame-timing.spec.ts', scenario: PANEL_SCEN, gpu: gpuRows, canvas2d: cpuRows }, null, 2)}
`,
      'utf8',
    )

    const L: string[] = []
    L.push('# 面板数扫描 —— 同屏 N 个 OFC 面板的帧预算')
    L.push('')
    L.push(`场景固定为 \`${PANEL_SCEN}\`（1600x900、200 bar × 40 档、三子面板 + 热图 + 墙 + 大单全开），只变同屏面板数。`)
    L.push('')
    L.push('为什么要测这个：单面板的 Canvas2D p95 只占 60fps 预算（16.7ms）的约一成，本身不构成瓶颈。')
    L.push('真正可能吃满预算的是多面板同屏——工作区容器上限是 42。')
    L.push('')
    L.push('`cpuTimeMs` 在多面板下取**所有面板 draw() 之和**，因为它们共用同一条主线程帧预算。')
    L.push('')
    L.push('| 面板数 | Canvas2D p50 | Canvas2D p95 | Canvas2D fps | GPU p50 | GPU p95 | GPU fps |')
    L.push('| ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
    for (let i = 0; i < PANEL_COUNTS.length; i += 1) {
      const c = cpuRows[i]!
      const g = gpuRows[i]!
      L.push(
        `| ${PANEL_COUNTS[i]} | ${fmt(c.cpuP50, 2)} | ${fmt(c.cpuP95, 2)} | ${fmt(c.fps, 1)} | ${fmt(g.cpuP50, 2)} | ${fmt(g.cpuP95, 2)} | ${fmt(g.fps, 1)} |`,
      )
    }
    L.push('')
    L.push('## 结论')
    L.push('')
    L.push('两条臂都随面板数近似线性增长，但斜率差一个量级。当前的 GpuBackend 是**每个面板各自持有')
    L.push('GPU 后端、各自的 surface、各自的提交与合成**，所以固定开销跟着面板数一起乘。')
    L.push('')
    L.push('这条数据否定的不是「GPU 加速」这个方向，而是「每面板一个 GPU 后端」这个结构。')
    L.push('要在高面板数下拿到收益，必须是**所有面板共用一个渲染器、一次提交**，而不是各画各的。')
    writeFileSync(resolve(OUT_DIR, 'panel-scaling.md'), `${L.join('\n')}\n`, 'utf8')

    for (const r of gpuRows) expect(r.backendKind).toBe('gpu')
    for (const r of cpuRows) expect(r.backendKind).toBe('canvas2d')
  })

  test('采集两条臂各两轮，写出对照报告与噪声底', async ({ browser }) => {
    test.setTimeout(15 * 60_000)

    const runs: Run[] = []

    // GPU 臂
    const gpuCtx = await browser.newContext()
    const gpuPage = await gpuCtx.newPage()
    const hasWebGPU = await (async () => {
      await gpuPage.goto('/lab/ofc-bench')
      return gpuPage.evaluate(() => 'gpu' in navigator)
    })()
    test.skip(!hasWebGPU, 'WebGPU 在本浏览器不可用；GPU 臂无法采集，跳过而不是假绿。')
    for (const round of [1, 2]) runs.push({ arm: 'gpu', round, results: await collect(gpuPage) })
    await gpuCtx.close()

    // Canvas2D 臂：抹掉 navigator.gpu，走引擎真实的回退路径
    const cpuCtx = await browser.newContext()
    await cpuCtx.addInitScript(() => {
      // 必须让 `'gpu' in navigator` 为 false。只把取值改成 undefined 是不够的——
      // 属性本身还在，in 判断依然为真，引擎的能力探测就不会走回退分支。
      try {
        delete (Navigator.prototype as unknown as Record<string, unknown>).gpu
      } catch {
        // 删不掉就退而求其次；下面的断言会把这种情况暴露出来，不会静默放过
      }
      if ('gpu' in navigator) {
        try {
          Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true })
        } catch {
          // 同上
        }
      }
    })
    const cpuPage = await cpuCtx.newPage()
    await cpuPage.goto('/lab/ofc-bench')
    await expect(cpuPage.getByTestId('bench-webgpu')).toHaveText('webgpu:no')
    for (const round of [1, 2]) runs.push({ arm: 'cpu', round, results: await collect(cpuPage) })
    await cpuCtx.close()

    const pick = (arm: Arm, round: number) => runs.find((r) => r.arm === arm && r.round === round)!.results
    const gpuNoise = noiseFloor(pick('gpu', 1), pick('gpu', 2))
    const cpuNoise = noiseFloor(pick('cpu', 1), pick('cpu', 2))
    const floor = Math.max(gpuNoise.max, cpuNoise.max)

    // 取两轮里较好的一轮（p50 较小）作为该臂的代表，避免单轮偶发抖动主导结论
    const best = (arm: Arm, id: string) => {
      const a = pick(arm, 1).find((r) => r.scenarioId === id)!
      const b = pick(arm, 2).find((r) => r.scenarioId === id)!
      return a.cpuP50 <= b.cpuP50 ? a : b
    }

    const ids = pick('gpu', 1).map((r) => r.scenarioId)
    const rows = ids.map((id) => {
      const g = best('gpu', id)
      const c = best('cpu', id)
      const delta = c.cpuP95 > 0 ? (c.cpuP95 - g.cpuP95) / c.cpuP95 : 0
      return { id, gpu: g, cpu: c, deltaP95: delta, meaningful: Math.abs(delta) > floor }
    })

    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(
      resolve(OUT_DIR, 'frame-timing.json'),
      `${JSON.stringify({ generatedBy: 'tests/e2e/ofc-frame-timing.spec.ts', frames: FRAMES, warmup: WARMUP, noiseFloor: { gpu: gpuNoise, cpu: cpuNoise, used: floor }, runs, rows }, null, 2)}\n`,
      'utf8',
    )

    const L: string[] = []
    L.push('# 帧时间对照 —— GPU vs Canvas2D')
    L.push('')
    L.push('由 `tests/e2e/ofc-frame-timing.spec.ts` 在真实浏览器里采集。fixture 与场景矩阵与')
    L.push('`docs/rendering/draw-census.md` 共用 `packages/ofc/src/bench/scenarios.ts`，scenario id 一一对应，可联表。')
    L.push('')
    L.push(`每个场景每条臂采 ${FRAMES} 帧，另丢弃前 ${WARMUP} 帧预热。GPU 后端是异步挂载的，预热同时覆盖它落地的时间。`)
    L.push('')
    L.push('两条臂的区别只有 `navigator.gpu` 是否存在——Canvas2D 臂走的是引擎真实的能力探测回退路径，')
    L.push('不是给引擎塞开关，因此这条臂同时验证了「WebGPU 不可用时画面照常」。')
    L.push('')
    L.push('## 噪声底')
    L.push('')
    L.push('同一条臂、同一台机器连跑两轮，取各场景 `cpuTimeMs` p50 的相对偏差最大值：')
    L.push('')
    L.push(`- GPU 臂两轮最大偏差：${(gpuNoise.max * 100).toFixed(1)}%`)
    L.push(`- Canvas2D 臂两轮最大偏差：${(cpuNoise.max * 100).toFixed(1)}%`)
    L.push(`- **本报告采用的噪声底：${(floor * 100).toFixed(1)}%**`)
    L.push('')
    L.push('低于噪声底的差异不计入收益。下表 `超噪声底` 一列为否时，该场景的差异不能被解读为加速或减速。')
    L.push('')
    L.push('## 对照')
    L.push('')
    L.push('| 场景 | 视口 | barW | GPU p50 | GPU p95 | 2D p50 | 2D p95 | GPU 相对 2D | 超噪声底 | 每帧合成 | GPU 臂后端 |')
    L.push('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | :---: |')
    for (const r of rows) {
      // 正数 = GPU 臂更慢。deltaP95 是「相对 2D 的改善率」，取负即为劣化率。
      const worse = -r.deltaP95
      const sign = worse >= 0 ? '+' : '−'
      L.push(
        `| \`${r.id}\` | ${r.gpu.viewport} | ${r.gpu.barWidth} | ${fmt(r.gpu.cpuP50)} | ${fmt(r.gpu.cpuP95)} | ${fmt(r.cpu.cpuP50)} | ${fmt(r.cpu.cpuP95)} | ${sign}${(Math.abs(worse) * 100).toFixed(1)}% | ${r.meaningful ? '是' : '否'} | ${fmt(r.gpu.compositesPerFrame, 1)} | ${r.gpu.backendKind} |`,
      )
    }
    L.push('')
    L.push('`GPU 相对 2D` 以 Canvas2D 臂的 p95 为基准：**正数表示 GPU 臂更慢**，负数表示更快。时间单位毫秒。')
    L.push('')
    L.push('`每帧合成` 是 GPU 臂每帧把离屏画布整幅 drawImage 回 2D 的次数。')
    L.push('它等于「GPU 段与非 GPU 段的交替次数」——每一次文字、clip、渐变、blit 都会打断 GPU 段并触发一次整幅合成。')
    L.push('')
    L.push('`GPU 臂后端` 是采集时引擎实际生效的后端（`engine.renderBackendKind`）。')
    L.push('这一列不是 `gpu` 就说明 GpuBackend 没挂上，该行量到的是 Canvas2D，对照无效。')
    L.push('')
    L.push('## 结论')
    L.push('')
    const regressions = rows.filter((r) => r.deltaP95 < 0 && r.meaningful)
    const wins = rows.filter((r) => r.deltaP95 > 0 && r.meaningful)
    L.push(
      `六个场景中，GPU 臂显著更慢的有 ${regressions.length} 个，显著更快的有 ${wins.length} 个，` +
        `其余落在噪声底（${(floor * 100).toFixed(1)}%）之内、不可判定。`,
    )
    L.push('')
    const dense = rows.find((r) => r.id === 'blocks-lod-dense')
    if (dense) {
      const worse = -dense.deltaP95
      L.push(
        `密集姿态 \`blocks-lod-dense\` 的 \`cpuTimeMs\` p95：Canvas2D ${fmt(dense.cpu.cpuP95)}ms，` +
          `GPU ${fmt(dense.gpu.cpuP95)}ms，GPU ${worse >= 0 ? '更慢' : '更快'} ${(Math.abs(worse) * 100).toFixed(1)}%，` +
          `噪声底 ${(floor * 100).toFixed(1)}%，${dense.meaningful ? '差异显著' : '差异不显著'}。` +
          `该场景 GPU 臂每帧合成 ${fmt(dense.gpu.compositesPerFrame, 1)} 次。`,
      )
    }
    L.push('')
    const labels = rows.find((r) => r.id === 'labels-lod')
    if (labels) {
      const worseLabels = -labels.deltaP95
      L.push(
        `出数字的 \`labels-lod\` 姿态 p95：Canvas2D ${fmt(labels.cpu.cpuP95)}ms，GPU ${fmt(labels.gpu.cpuP95)}ms，` +
          `GPU ${worseLabels >= 0 ? '更慢' : '更快'} ${(Math.abs(worseLabels) * 100).toFixed(1)}%，` +
          `每帧合成 ${fmt(labels.gpu.compositesPerFrame, 1)} 次。` +
          '足迹数字仍走 Canvas2D 时，每次文字调用都会打断 GPU 段并触发一次整幅合成，' +
          '所以合成次数随文字数量增长——这是判断 CERE-354（glyph atlas）优先级的直接依据。',
      )
    }
    L.push('')
    L.push('## 段是被谁打断的')
    L.push('')
    L.push('每帧的合成次数等于「GPU 工作段被终结的次数」。连续的文字调用之间没有累积的 GPU 实例，')
    L.push('`flushFrame` 会提前返回，所以一整段文字只塌缩成一次终结——段数并不随文字条数增长。')
    L.push('下表按终结原因拆开每帧平均段数，决定下一步该消除哪一类打断。')
    L.push('')
    const reasonKeys = [...new Set(rows.flatMap((r) => Object.keys(r.gpu.flushReasonsPerFrame ?? {})))].sort()
    L.push(`| 场景 | ${reasonKeys.join(' | ')} |`)
    L.push(`| --- | ${reasonKeys.map(() => '---:').join(' | ')} |`)
    for (const r of rows) {
      const m = r.gpu.flushReasonsPerFrame ?? {}
      L.push(`| \`${r.id}\` | ${reasonKeys.map((k) => fmt(m[k] ?? 0, 1)).join(' | ')} |`)
    }
    L.push('')
    L.push('## 复现')
    L.push('')
    L.push('```')
    L.push('npx playwright test tests/e2e/ofc-frame-timing.spec.ts')
    L.push('```')
    L.push('')
    L.push('两轮原始数据在 `frame-timing.json` 的 `runs` 字段，可自行核对噪声底的算法。')
    writeFileSync(resolve(OUT_DIR, 'frame-timing.md'), `${L.join('\n')}\n`, 'utf8')

    // 采集本身必须有效：GPU 臂的后端必须真的是 GpuBackend，否则两条臂量的是同一条路径，对照无意义。
    // 判据用 engine.renderBackendKind 而不是 gpuTimeMs——后者来自足迹实例渲染器，与 GpuBackend 无关。
    expect(rows.map((r) => `${r.id}:${r.gpu.backendKind}`)).toEqual(rows.map((r) => `${r.id}:gpu`))
    expect(rows.map((r) => `${r.id}:${r.cpu.backendKind}`)).toEqual(rows.map((r) => `${r.id}:canvas2d`))
    for (const r of rows) {
      expect(r.gpu.frames).toBe(FRAMES)
      expect(r.cpu.frames).toBe(FRAMES)
    }
  })
})
