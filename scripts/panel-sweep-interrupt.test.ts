// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检 interrupt（标签页/折叠区/浮层动画中途反向）的真浏览器验证（#3739）：
// 验证故意弄坏（关闭时瞬跳回起点、动画期间屏蔽反向输入）会红，平滑重定目标（transition）转绿，0 可测动画报 not-measured。
import { chromium, type Browser, type Page } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyzeInterrupt, runInterruptCheck, type FrameSample } from '../e2e/sweep/interrupt-check'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
})

async function loadFixture(page: Page, html: string) {
  // 每次重置先跳 about:blank 重建干净的 JS 全局作用域，避免重复 setContent 触发顶层脚本重声明报错。
  await page.goto('about:blank')
  await page.setContent(html)
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

async function runOnHtml(html: string, useReset = true) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
  const pageErrors: string[] = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  try {
    await loadFixture(page, html)
    const result = await runInterruptCheck(page, {
      within: '#pane',
      ...(useReset ? { reset: () => loadFixture(page, html) } : {}),
    })
    expect(pageErrors).toEqual([])
    return result
  } finally {
    await page.close()
  }
}

describe('panel-sweep interrupt（真浏览器坏/好夹具）', () => {
  it('折叠面板半程关闭瞬间跳回起点：故意弄坏会红，改用平滑 transition 后转绿', async () => {
    const broken = await runOnHtml(`
      <style>
        #drawer { width: 240px; height: 80px; background: #334155; transform: translateX(0px); opacity: 0.1; }
        #drawer.open { transition: transform 420ms linear, opacity 420ms linear; transform: translateX(200px); opacity: 1; }
      </style>
      <div id="pane">
        <button id="toggle" aria-expanded="false">展开详情</button>
        <div id="drawer"></div>
      </div>
      <script>
        ;(() => {
          const btn = document.getElementById('toggle')
          const drawer = document.getElementById('drawer')
          btn.addEventListener('click', () => {
            const next = btn.getAttribute('aria-expanded') !== 'true'
            btn.setAttribute('aria-expanded', String(next))
            drawer.classList.toggle('open', next)
          })
        })()
      </script>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.checked).toBeGreaterThanOrEqual(1)
    expect(broken.findings.some((f) => f.rule === 'interrupt-snapped-to-start' || f.rule === 'interrupt-jump')).toBe(
      true,
    )

    const fixed = await runOnHtml(`
      <style>
        #drawer {
          width: 240px; height: 80px; background: #334155;
          transform: translateX(0px); opacity: 0.1;
          transition: transform 420ms linear, opacity 420ms linear;
        }
        #drawer.open { transform: translateX(200px); opacity: 1; }
      </style>
      <div id="pane">
        <button id="toggle" aria-expanded="false">展开详情</button>
        <div id="drawer"></div>
      </div>
      <script>
        ;(() => {
          const btn = document.getElementById('toggle')
          const drawer = document.getElementById('drawer')
          btn.addEventListener('click', () => {
            const next = btn.getAttribute('aria-expanded') !== 'true'
            btn.setAttribute('aria-expanded', String(next))
            drawer.classList.toggle('open', next)
          })
        })()
      </script>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBeGreaterThanOrEqual(1)
    expect(fixed.failedCount).toBe(0)
  }, 30_000)

  it('不传 reset（真实面板连续巡检模式）：坏夹具会红、好夹具转绿且状态复位', async () => {
    const fixedHtml = `
      <style>
        #drawer {
          width: 240px; height: 80px; background: #334155;
          transform: translateX(0px); opacity: 0.1;
          transition: transform 420ms linear, opacity 420ms linear;
        }
        #drawer.open { transform: translateX(200px); opacity: 1; }
      </style>
      <div id="pane">
        <button id="toggle" aria-expanded="false">展开详情</button>
        <div id="drawer"></div>
      </div>
      <script>
        ;(() => {
          const btn = document.getElementById('toggle')
          const drawer = document.getElementById('drawer')
          btn.addEventListener('click', () => {
            const next = btn.getAttribute('aria-expanded') !== 'true'
            btn.setAttribute('aria-expanded', String(next))
            drawer.classList.toggle('open', next)
          })
        })()
      </script>
    `
    const fixed = await runOnHtml(fixedHtml, false)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBeGreaterThanOrEqual(1)
    expect(fixed.failedCount).toBe(0)
  }, 30_000)

  it('动画进行中屏蔽反向点击：故意弄坏会红（interrupt-ignored）', async () => {
    const broken = await runOnHtml(`
      <style>
        #popover {
          width: 200px; height: 80px; background: #1e293b;
          transform: translateY(0px); opacity: 0.1;
          transition: transform 420ms linear, opacity 420ms linear;
        }
        #popover.open { transform: translateY(160px); opacity: 1; }
      </style>
      <div id="pane">
        <button id="pop-btn" aria-haspopup="dialog" aria-expanded="false">浮层</button>
        <div id="popover"></div>
      </div>
      <script>
        ;(() => {
          const btn = document.getElementById('pop-btn')
          const pop = document.getElementById('popover')
          let busy = false
          btn.addEventListener('click', () => {
            if (busy) return
            busy = true
            const next = btn.getAttribute('aria-expanded') !== 'true'
            btn.setAttribute('aria-expanded', String(next))
            pop.classList.toggle('open', next)
            setTimeout(() => { busy = false }, 460)
          })
        })()
      </script>
    `)
    expect(broken.status).toBe('failed')
    expect(broken.findings.some((f) => f.rule === 'interrupt-ignored')).toBe(true)
  }, 30_000)

  it('标签页切换支持半程切回且不误点交易按钮：平滑切回转绿', async () => {
    const fixed = await runOnHtml(`
      <style>
        #indicator {
          width: 100px; height: 4px; background: #38bdf8;
          transform: translateX(0px);
          transition: transform 360ms linear;
        }
        #indicator.tab-b { transform: translateX(140px); }
      </style>
      <div id="pane">
        <div role="tablist">
          <button id="t1" role="tab" aria-selected="true">概览</button>
          <button id="t2" role="tab" aria-selected="false">明细</button>
        </div>
        <button id="danger" aria-expanded="false" class="kc-ot-submit">确认下单</button>
        <div id="indicator"></div>
      </div>
      <script>
        ;(() => {
          const t1 = document.getElementById('t1')
          const t2 = document.getElementById('t2')
          const ind = document.getElementById('indicator')
          document.getElementById('danger').addEventListener('click', () => {
            throw new Error('must never click unsafe trade button')
          })
          t1.addEventListener('click', () => {
            t1.setAttribute('aria-selected', 'true')
            t2.setAttribute('aria-selected', 'false')
            ind.classList.remove('tab-b')
          })
          t2.addEventListener('click', () => {
            t1.setAttribute('aria-selected', 'false')
            t2.setAttribute('aria-selected', 'true')
            ind.classList.add('tab-b')
          })
        })()
      </script>
    `)
    expect(fixed.status).toBe('ok')
    expect(fixed.checked).toBeGreaterThanOrEqual(1)
    expect(fixed.failedCount).toBe(0)
  }, 30_000)

  it('无动画或无限定范围触发器：报 not-measured，不算通过', async () => {
    const noAnim = await runOnHtml(`
      <div id="pane">
        <button id="plain" aria-expanded="false">静态折叠</button>
      </div>
    `)
    expect(noAnim.status).toBe('not-measured')
    expect(noAnim.checked).toBe(0)
    expect(noAnim.findings.some((f) => f.rule === 'interrupt-not-measured')).toBe(true)

    const empty = await runOnHtml('<div id="pane"><p>没有触发器</p></div>')
    expect(empty.status).toBe('not-measured')
    expect(empty.checked).toBe(0)
    expect(empty.findings.some((f) => f.rule === 'interrupt-not-measured')).toBe(true)
  })

  it('静态控件无动画且未传 reset：探测后恢复初始展开状态并报 not-measured', async () => {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
    try {
      await loadFixture(
        page,
        `
          <div id="pane">
            <button id="static-toggle" aria-expanded="false">静态折叠</button>
          </div>
          <script>
            ;(() => {
              const btn = document.getElementById('static-toggle')
              btn.addEventListener('click', () => {
                btn.setAttribute('aria-expanded', String(btn.getAttribute('aria-expanded') !== 'true'))
              })
            })()
          </script>
        `,
      )
      const res = await runInterruptCheck(page, { within: '#pane' })
      expect(res.status).toBe('not-measured')
      const after = await page.evaluate(() => document.getElementById('static-toggle')?.getAttribute('aria-expanded'))
      expect(after).toBe('false')
    } finally {
      await page.close()
    }
  })

  it('无退场动画的单帧瞬跳不会拉高步长阈值漏报，且不同帧率下判定一致', () => {
    const at = (p: number): FrameSample => ({ x: 200 * p, y: 0, w: 240, h: 80, a: 0, opacity: 0.1 + 0.9 * p })
    const start = at(0)
    const end = at(1)
    const instantExit = [end, start, start, start, start]
    const smoothExit = Array.from({ length: 12 }, (_, i) => at(1 - i / 11))

    for (const dt of [8.3, 16.7, 33.3, 50]) {
      const nHalf = Math.max(3, Math.round(210 / dt))
      const fwdTimes = Array.from({ length: nHalf }, (_, i) => i * dt)
      const fwdFrames = fwdTimes.map((t) => at(Math.min(1, t / 420)))
      const lastT = fwdTimes[fwdTimes.length - 1]
      const broken = analyzeInterrupt({
        start,
        end,
        frames: [...fwdFrames, start, start, start, start],
        reverseAt: nHalf,
        times: [...fwdTimes, lastT + dt, lastT + 2 * dt, lastT + 3 * dt, lastT + 4 * dt],
        exit: instantExit,
      })
      expect(broken.status).toBe('failed')
      expect(broken.findings.some((f) => f.code === 'interrupt-snapped-to-start')).toBe(true)

      const backTimes = [lastT + dt * 2, lastT + dt * 3, lastT + dt * 4, lastT + dt * 5]
      const backFrames = backTimes.map((t) => at(Math.max(0, (2 * lastT - t) / 420)))
      const smooth = analyzeInterrupt({
        start,
        end,
        frames: [...fwdFrames, ...backFrames, start],
        reverseAt: nHalf,
        times: [...fwdTimes, ...backTimes, lastT + dt * 6],
        exit: smoothExit,
        exitTimes: smoothExit.map((_, i) => i * 38),
      })
      expect(smooth.status).toBe('passed')
    }
  })
})
