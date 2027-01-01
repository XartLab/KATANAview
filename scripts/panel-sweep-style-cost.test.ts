// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检 style-cost（交互时样式重算与选择器耗时）的真浏览器验证（#3739）：
// 验证故意构造的重选择器样式重算会红、轻量化后转绿、0 安全触发器或空跟踪报 not-measured，且绝不点击交易危险控件。
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { analyzeStyleCost, runStyleCost } from '../e2e/sweep/style-cost'

let browser: Browser

beforeAll(async () => {
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
})

describe('panel-sweep style-cost（真浏览器坏/好夹具 + 纯分析边界）', () => {
  it('昂贵通配/深层属性选择器在大量节点上重算：故意弄坏会红，换成轻量类选择器后转绿', async () => {
    const brokenPage = await browser.newPage({ viewport: { width: 640, height: 480 } })
    try {
      await brokenPage.setContent(`
        <style>
          #pane.active div div * [data-tag*="row-item"]:not(.never-a):not(.never-b) > span {
            color: #f43f5e;
          }
          .btn { padding: 6px 12px; }
        </style>
        <div id="pane">
          <button id="toggle" class="btn">切换密度</button>
          <div id="grid"></div>
        </div>
        <script>
          const grid = document.getElementById('grid')
          const frag = document.createDocumentFragment()
          for (let i = 0; i < 1600; i += 1) {
            const outer = document.createElement('div')
            const mid = document.createElement('div')
            const wrap = document.createElement('div')
            const cell = document.createElement('div')
            cell.setAttribute('data-tag', 'row-item-' + i)
            const label = document.createElement('span')
            label.textContent = String(i)
            cell.appendChild(label)
            wrap.appendChild(cell)
            mid.appendChild(wrap)
            outer.appendChild(mid)
            frag.appendChild(outer)
          }
          grid.appendChild(frag)
          const pane = document.getElementById('pane')
          document.getElementById('toggle').addEventListener('click', () => {
            for (let k = 0; k < 20; k += 1) {
              pane.classList.toggle('active')
              void pane.offsetHeight
            }
          })
        </script>
      `)
      const broken = await runStyleCost(brokenPage, { within: '#pane', settleMs: 250 })
      expect(broken.recalcs).toBeGreaterThan(0)
      expect(broken.selectorsSeen).toBeGreaterThan(0)
      expect(broken.matchingMs).toBeGreaterThanOrEqual(1)
      expect(broken.summary.status).toBe('failed')
      expect(broken.summary.findings.some((f) => f.rule === 'style-cost-selector')).toBe(true)
    } finally {
      await brokenPage.close()
    }

    const fixedPage = await browser.newPage({ viewport: { width: 640, height: 480 } })
    try {
      await fixedPage.setContent(`
        <style>
          .badge-on { color: #38bdf8; }
          .btn { padding: 6px 12px; }
        </style>
        <div id="pane">
          <button id="toggle" class="btn">切换密度</button>
          <span id="badge">普通</span>
        </div>
        <script>
          const badge = document.getElementById('badge')
          document.getElementById('toggle').addEventListener('click', () => {
            badge.classList.toggle('badge-on')
            void badge.offsetHeight
          })
        </script>
      `)
      const fixed = await runStyleCost(fixedPage, { within: '#pane', settleMs: 250 })
      expect(fixed.selectorsSeen).toBeGreaterThan(0)
      expect(fixed.summary.status).toBe('ok')
      expect(fixed.summary.failedCount).toBe(0)
    } finally {
      await fixedPage.close()
    }
  }, 30_000)

  it('仅含交易危险按钮或无触发器：跳过危险按钮并报 not-measured，不算通过', async () => {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
    try {
      await page.setContent(`
        <div id="pane">
          <button id="danger" class="kc-ot-submit">确认下单</button>
          <button id="estop" data-estop="1">紧急停止</button>
        </div>
        <script>
          for (const id of ['danger', 'estop']) {
            document.getElementById(id).addEventListener('click', () => {
              throw new Error('must never click unsafe trade control')
            })
          }
        </script>
      `)
      const res = await runStyleCost(page, { within: '#pane', settleMs: 150 })
      expect(res.summary.status).toBe('not-measured')
      expect(res.summary.checked).toBe(0)
      expect(res.summary.findings.some((f) => f.rule === 'style-cost-not-measured')).toBe(true)
    } finally {
      await page.close()
    }
  })

  it('空跟踪事件报 not-measured；均匀分布的 20 条选择器不误报', () => {
    const empty = analyzeStyleCost([])
    expect(empty.summary.status).toBe('not-measured')
    expect(empty.summary.findings.some((f) => f.rule === 'style-cost-not-measured')).toBe(true)

    const timings = Array.from({ length: 20 }, (_, i) => ({
      selector: `.row-${i}`,
      'elapsed (us)': 600,
      match_attempts: 100,
      match_count: 50,
    }))
    const balanced = analyzeStyleCost([
      { name: 'UpdateLayoutTree', dur: 12000, args: { elementCount: 400 } },
      { name: 'SelectorStats', args: { selector_stats: { selector_timings: timings } } },
    ])
    expect(balanced.summary.status).toBe('ok')
    expect(balanced.matchingMs).toBe(12)
    expect(balanced.summary.failedCount).toBe(0)
  })
})
