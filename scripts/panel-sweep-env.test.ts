// SPDX-License-Identifier: AGPL-3.0-only
// 换环境的三项检查（主题对比度、慢网、断线再连）：弄坏会红、修好会绿，都在真浏览器里跑。
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { chromium, type Browser, type Page } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { contrast, runReconnect, runSlow, runThemes, SLOW_MS, wire } from '../e2e/sweep/env'
import { audit } from '../e2e/sweep/measure'
import { installOwner } from '../e2e/sweep/owner'

// ws 是服务包的依赖，从那边取，根目录不再加一份。
type Sockets = { on(event: 'connection', use: (socket: { send(text: string): void }) => void): void }
const { WebSocketServer } = createRequire(new URL('../packages/service/package.json', import.meta.url))('ws') as {
  WebSocketServer: new (options: { server: Server }) => Sockets
}

const FRAMES = 60

let browser: Browser
let http: Server
const pages: string[] = []
beforeAll(async () => {
  browser = await chromium.launch()
  http = createServer((req, res) =>
    res.setHeader('content-type', 'text/html; charset=utf-8').end(pages[Number(req.url?.slice(1))] ?? ''),
  )
  // 一连上就连发一串：数据帧要晚到，夹在中间的收尾帧不用，先后仍要原样。
  new WebSocketServer({ server: http }).on('connection', (socket) => {
    for (let n = 1; n <= FRAMES; n++) socket.send(JSON.stringify({ type: n % 3 ? 'data' : 'end', n }))
  })
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
})
afterAll(async () => {
  await browser.close()
  http.closeAllConnections()
  http.close()
})

async function withPage<T>(body: string, use: (page: Page, open: () => Promise<void>) => Promise<T>): Promise<T> {
  const at =
    pages.push(
      `<style>body{margin:0}#pane{width:320px;height:200px;font:14px/20px sans-serif;background:#111;color:#eee}</style><div id="pane">${body}</div>`,
    ) - 1
  const page = await browser.newPage()
  try {
    await page.addInitScript(installOwner)
    return await use(page, async () => {
      await page.goto(`http://127.0.0.1:${(http.address() as AddressInfo).port}/${at}`)
    })
  } finally {
    await page.close()
  }
}

describe('正在淡入的字', () => {
  // 每 30 毫秒换一个新的、从三成透明淡入 5 秒：不管什么时候量，都赶在淡入中间。
  const fading = (color: string) => `
    <style>@keyframes in{from{opacity:.3}}#pane p{margin:0;color:${color};animation:in 5s}</style><div id="at"></div>
    <script>setInterval(() => { document.querySelector('#at').innerHTML = '<p>失衡 39.3%</p>' }, 30)</script>`
  const both = (color: string) =>
    withPage(fading(color), async (page, open) => {
      await open()
      const axe = await audit(page, createRequire(import.meta.url).resolve('axe-core/axe.min.js'))
      const themes = await runThemes(page, ['graphite'])
      return [...axe.findings, ...themes.findings].map((f) => f.rule)
    })

  it('按停稳以后的颜色量，不报', async () => {
    expect(await both('#949494')).toEqual([])
  })

  it('停稳以后也看不清的照样红', async () => {
    expect(await both('#333')).toEqual(['axe:color-contrast', 'theme-contrast'])
  })
})

describe('主题对比度', () => {
  const measure = (body: string) =>
    withPage(body, async (page, open) => {
      await open()
      return page.evaluate(contrast, 3)
    })

  it('浅灰字落在白底上会红', async () => {
    const { findings, checked } = await measure('<div style="background:#fff;color:#dbdbdb">1234.5</div>')
    expect(checked).toBe(1)
    expect(findings.map((f) => [f.rule, f.text])).toEqual([['theme-contrast', '1234.5']])
  })

  it('认得兄弟色块垫的底、不接鼠标的色块和 color(srgb …)；底色换成看不清的照样红', async () => {
    const pill = (color: string) => `
      <button style="position:relative;background:none;border:0;color:#111;height:30px">
        <span style="position:absolute;inset:0;background:${color};pointer-events:none"></span>
        <span style="position:relative">全部</span>
      </button>`
    expect(await measure(pill('color(srgb 0.9 0.9 0.9)'))).toEqual({ findings: [], checked: 1 })
    expect((await measure(pill('color(srgb 0.1 0.1 0.1)'))).findings).toHaveLength(1)
  })

  it('画布里给老浏览器看的字不量，一个字都没量到 checked 是 0', async () => {
    expect(await measure('<canvas width="100" height="40" style="color:#111">绘制画布</canvas>')).toEqual({
      findings: [],
      checked: 0,
    })
  })
})

const socket = (onData: string) => `<p id="out">等数据</p><script>
  const out = document.querySelector('#out')
  const connect = () => {
    const ws = new WebSocket(location.href.replace('http', 'ws'))
    ws.onmessage = (e) => { const data = JSON.parse(e.data); ${onData} }
    ws.onclose = () => { if (window.noRetry) return; window.again = true; setTimeout(connect, 300) }
  }
  connect()
</script>`

describe('慢网', () => {
  it('每帧各晚 3 秒，先后不变，不会越排越久', async () => {
    const times = await withPage(
      socket('(window.got ??= []).push([data.n, performance.now()])'),
      async (page, open) => {
        await wire(page, SLOW_MS)
        await open()
        await page.waitForFunction(() => (window as unknown as { got?: unknown[] }).got?.length === 60)
        return page.evaluate(() => (window as unknown as { got: [number, number][] }).got)
      },
    )
    expect(times.map(([n]) => n)).toEqual(Array.from({ length: FRAMES }, (_, i) => i + 1))
    expect(times[0][1]).toBeGreaterThan(SLOW_MS - 200)
    expect(times[FRAMES - 1][1] - times[0][1]).toBeLessThan(1000)
  })

  it('等的时候一片空白会红；数据到了还在转也会红；正常的不红', async () => {
    const run = (body: string) => withPage(body, runSlow).then((r) => r.findings.map((f) => f.rule))
    const [blank, stuck, good] = await Promise.all([
      run(socket('').replace('等数据', '')),
      run(`<div aria-busy="true">载入中</div>${socket('')}`),
      run(socket("out.textContent = '到了'")),
    ])
    expect(blank).toContain('blank')
    expect(stuck).toEqual(['stuck-loading'])
    expect(good).toEqual([])
  }, 60_000)
})

describe('断线再连', () => {
  it('连回来却一直在转会红，连回来照常显示不红，没连回来算没测到', async () => {
    const run = (body: string) =>
      withPage(body, runReconnect).then((r) => ({ rules: r.findings.map((f) => f.rule), measured: r.checked > 0 }))
    const [stuck, good, gone] = await Promise.all([
      run(socket("if (window.again) out.setAttribute('aria-busy', 'true')")),
      run(socket("out.textContent = '到了'")),
      run(`<script>window.noRetry = true</script>${socket('')}`),
    ])
    expect(stuck).toEqual({ rules: ['stuck-loading'], measured: true })
    expect(good).toEqual({ rules: [], measured: true })
    expect(gone).toEqual({ rules: [], measured: false })
  }, 60_000)
})
