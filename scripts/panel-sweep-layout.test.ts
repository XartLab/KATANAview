// SPDX-License-Identifier: AGPL-3.0-only
// 面板巡检 skeleton-match（骨架对齐）与 delayed-layout-shift（延迟数据布局跳动）的真浏览器验证（#3739）：
// 用 node:http 本地服务配真实 Chromium，验证「故意弄坏会红」「修好后转绿」与「没观测到骨架/延迟请求必报 not-measured」。
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { runDelayedSkeletonAndLayoutShift } from '../e2e/sweep/skeleton-layout-shift'

let server: Server
let browser: Browser
let origin: string

const PAGES: Record<string, string> = {
  '/skeleton-broken': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div id="card" data-skeleton-slot style="background:#222;color:#fff;">
        <div data-skeleton style="height:36px;">Loading...</div>
      </div>
    </div>
    <script>
      fetch('/api/data').then((r) => r.json()).then((d) => {
        document.getElementById('card').innerHTML = '<div style="height:180px;">' + d.title + '</div>'
      })
    </script>
  </body></html>`,
  '/skeleton-fixed': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div id="card" data-skeleton-slot style="background:#222;color:#fff;">
        <div data-skeleton style="height:180px;">Loading...</div>
      </div>
    </div>
    <script>
      fetch('/api/data').then((r) => r.json()).then((d) => {
        document.getElementById('card').innerHTML = '<div style="height:180px;">' + d.title + '</div>'
      })
    </script>
  </body></html>`,
  '/shift-broken': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div id="slot"></div>
      <button id="act" style="padding:8px 16px;">刷新行情</button>
    </div>
    <script>
      fetch('/api/data').then((r) => r.json()).then((d) => {
        document.getElementById('slot').innerHTML = '<div style="height:180px;background:#333;color:#fff;">' + d.title + '</div>'
      })
    </script>
  </body></html>`,
  '/shift-fixed': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div id="slot" style="min-height:180px;"></div>
      <button id="act" style="padding:8px 16px;">刷新行情</button>
    </div>
    <script>
      fetch('/api/data').then((r) => r.json()).then((d) => {
        document.getElementById('slot').innerHTML = '<div style="height:180px;background:#333;color:#fff;">' + d.title + '</div>'
      })
    </script>
  </body></html>`,
  '/static-empty': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;"><p>纯静态面板，无骨架无异步请求</p></div>
  </body></html>`,
  '/skeleton-dup-rows': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div class="kc-mini" aria-busy="true" style="height:24px;">loading 1</div>
      <div class="kc-mini" aria-busy="true" style="height:24px;">loading 2</div>
    </div>
    <script>
      fetch('/api/data').then((r) => r.json()).then(() => {
        const rows = document.querySelectorAll('.kc-mini')
        rows[0].removeAttribute('aria-busy')
        rows[0].style.height = '24px'
        rows[0].textContent = 'row 1 ok'
        rows[1].removeAttribute('aria-busy')
        rows[1].style.height = '96px'
        rows[1].textContent = 'row 2 taller'
      })
    </script>
  </body></html>`,
  '/skeleton-stuck': `<!doctype html><html><body style="margin:0">
    <div id="pane" style="width:400px;padding:12px;">
      <div id="stuck" class="kc-mini" aria-busy="true" style="height:36px;">still loading</div>
    </div>
  </body></html>`,
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? '/'
    if (path === '/api/data') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ title: 'SIM1USDT-PERP 实时快照' }))
      return
    }
    const html = PAGES[path]
    if (html) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address() as AddressInfo
  origin = `http://127.0.0.1:${addr.port}`
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
})

async function runPath(path: string) {
  const page = await browser.newPage({ viewport: { width: 520, height: 420 } })
  try {
    return await runDelayedSkeletonAndLayoutShift(page, {
      navigate: async () => {
        await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' })
      },
      within: '#pane',
      holdMs: 350,
      settleMs: 900,
    })
  } finally {
    await page.close()
  }
}

describe('panel-sweep skeleton-match 与 delayed-layout-shift（真浏览器坏/好夹具）', () => {
  it('骨架屏高度与加载后内容不一致：故意弄坏会红，预留一致高度后转绿', async () => {
    const broken = await runPath('/skeleton-broken')
    expect(broken.skeletonMatch.status).toBe('failed')
    expect(broken.skeletonMatch.checked).toBe(1)
    expect(broken.skeletonMatch.findings.some((f) => f.rule === 'skeleton-mismatch')).toBe(true)

    const fixed = await runPath('/skeleton-fixed')
    expect(fixed.skeletonMatch.status).toBe('ok')
    expect(fixed.skeletonMatch.checked).toBe(1)
    expect(fixed.skeletonMatch.failedCount).toBe(0)
  })

  it('延迟数据到达把按钮往下顶：故意弄坏会红，预留固定高度槽位后转绿', async () => {
    const broken = await runPath('/shift-broken')
    expect(broken.held).toBeGreaterThanOrEqual(1)
    expect(broken.layoutShift.status).toBe('failed')
    expect(broken.layoutShift.findings.some((f) => f.rule === 'delayed-layout-shift')).toBe(true)

    const fixed = await runPath('/shift-fixed')
    expect(fixed.held).toBeGreaterThanOrEqual(1)
    expect(fixed.cls).toBe(0)
    expect(fixed.layoutShift.status).toBe('ok')
    expect(fixed.layoutShift.failedCount).toBe(0)
  })

  it('未观测到骨架且未拦截到延迟请求：两项均报 not-measured，不算通过', async () => {
    const res = await runPath('/static-empty')
    expect(res.held).toBe(0)
    expect(res.skeletonMatch.status).toBe('not-measured')
    expect(res.skeletonMatch.findings.some((f) => f.rule === 'skeleton-not-measured')).toBe(true)
    expect(res.layoutShift.status).toBe('not-measured')
    expect(res.layoutShift.findings.some((f) => f.rule === 'delayed-layout-shift-not-measured')).toBe(true)
  })

  it('同类多行骨架按元素身份分别检查：首行对齐但次行错位时不会漏报', async () => {
    const res = await runPath('/skeleton-dup-rows')
    expect(res.skeletonMatch.checked).toBe(2)
    expect(res.skeletonMatch.status).toBe('failed')
    expect(res.skeletonMatch.findings.some((f) => f.rule === 'skeleton-mismatch')).toBe(true)
  })

  it('等待结束仍未退出加载态的骨架：报 not-measured，不当作通过', async () => {
    const res = await runPath('/skeleton-stuck')
    expect(res.skeletonMatch.status).toBe('not-measured')
    expect(res.skeletonMatch.checked).toBe(0)
    expect(res.skeletonMatch.notMeasuredCount).toBe(1)
    expect(res.skeletonMatch.findings.some((f) => f.rule === 'skeleton-still-loading')).toBe(true)
  })
})
