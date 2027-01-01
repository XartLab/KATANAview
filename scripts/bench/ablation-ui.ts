// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import { connect } from 'node:net'
import { loadavg, tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium, type Browser, type CDPSession, type Page } from '@playwright/test'
import { readHandoff } from '../../packages/service/src/handoff.ts'
import { isSameOrigin, SERVICE_ENDPOINT_PATH } from '../service-handoff-plugin.ts'

export type UiAblationArmId =
  | 'baseline'
  | 'no_composited_demote'
  | 'no_animations'
  | 'no_push_batching'
  | 'no_virtual_list'
  | 'no_css_token_layers'
  | 'no_code_splitting'

export type UiArmResult = {
  arm: UiAblationArmId
  description: string
  bundleMode: 'split' | 'unsplit'
  firstScreenAssetsCount: number
  firstScreenGzipBytes: number
  coldLoadMs: number
  measureSeconds: number
  loadBefore: number
  loadAfter: number
  longTaskCount: number
  longTaskTotalMs: number
  longTaskMaxMs: number
  loafCount: number
  loafTotalMs: number
  loafMaxMs: number
  totalFrames: number
  droppedFramesOver33ms: number
  jankFramesOver20ms: number
  frameP50Ms: number
  frameP95Ms: number
  frameMaxMs: number
  clickSamples: number
  clickToPaintP50Ms: number
  clickToPaintP95Ms: number
  clickToPaintMaxMs: number
  taskMsPerSecond: number
  scriptMsPerSecond: number
  jsHeapStartMB: number
  jsHeapPeakMB: number
  jsHeapEndMB: number
  manipulationCheck: {
    domNodes: number
    mountedRows: number
    canvases: number
    wsFramesReplayed: number
    wsLiveFramesReceived: number
    rafCallsUnbatched: number
    waapiAnimationsIntercepted: number
    cssVarsFlattened: number
    cssTokenMaxDepth: number
    panelsPresent: number
    panelsChanged: number
  }
  errors: string[]
}

export type UiAblationReport = {
  generatedAtUtc: string
  viewport: { width: number; height: number; dpr: number }
  pushConfig: { replayHz: number; measureSeconds: number; warmupSeconds: number; clicksPerArm: number }
  bundles: {
    split: { firstScreenAssetsCount: number; firstScreenGzipBytes: number }
    unsplit: { firstScreenAssetsCount: number; firstScreenGzipBytes: number; addedLazyAssets: number }
  }
  arms: UiArmResult[]
}

const ASSET_REF = /(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g

function firstScreenSizes(dist: string, html: string): { file: string; bytes: number }[] {
  const files = [...new Set([...html.matchAll(ASSET_REF)].map((m) => m[1]!))].sort((a, b) => a.localeCompare(b))
  return files
    .map((file) => ({ file, bytes: gzipSync(readFileSync(join(dist, file))).length }))
    .sort((a, b) => b.bytes - a.bytes)
}

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const SYMBOL = 'SIM1USDT-PERP.SIM'
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function round(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))
  return sorted[idx]!
}

async function portBusy(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => {
      socket.destroy()
      done(true)
    })
    socket.once('error', () => done(false))
  })
}

type UiPorts = { servicePort: number; splitPort: number; unsplitPort: number }

async function findFreePorts(startPort: number): Promise<UiPorts> {
  for (let p = startPort; p < startPort + 100; p += 3) {
    const busy = await Promise.all([portBusy(p), portBusy(p + 1), portBusy(p + 2)])
    if (busy.every((b) => !b)) return { servicePort: p, splitPort: p + 1, unsplitPort: p + 2 }
  }
  throw new Error('Could not find 3 free TCP ports for UI ablation')
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

export function buildUnsplitHtml(splitHtml: string, lazyCss: readonly string[], lazyJs: readonly string[]): string {
  const cssTags = lazyCss.map((rel) => `<link rel="stylesheet" href="./${rel}">`).join('\n')
  const preloadTags = lazyJs.map((rel) => `<link rel="modulepreload" href="./${rel}">`).join('\n')
  const imports = lazyJs.map((rel) => `import('./${rel}')`).join(',')
  const eagerBoot = `<script type="module">await Promise.allSettled([${imports}]);</script>`
  return splitHtml.replace('</head>', `${cssTags}\n${preloadTags}\n${eagerBoot}\n</head>`)
}

function startBundleServer(distDir: string, port: number, handoffFile: string): Promise<Server> {
  const rootDir = resolve(distDir)
  const server = createServer((req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0] ?? '/'
    if (reqPath === SERVICE_ENDPOINT_PATH) {
      if (req.method !== 'GET') {
        res.writeHead(405, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'method_not_allowed' }))
        return
      }
      if (!isSameOrigin(req.headers)) {
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ error: 'forbidden' }))
        return
      }
      readHandoff(handoffFile)
        .then((handoff) => {
          const status = handoff ? 200 : 404
          const body = handoff ? { url: handoff.url, token: handoff.token } : { error: 'no_service' }
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify(body))
        })
        .catch((err: unknown) => {
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'handoff_failed' }))
        })
      return
    }
    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
    const candidate = resolve(rootDir, rel)
    const isFile = candidate.startsWith(rootDir) && existsSync(candidate) && statSync(candidate).isFile()
    const filePath = isFile ? candidate : join(rootDir, 'index.html')
    const ext = extname(filePath)
    res.writeHead(200, {
      'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    res.end(readFileSync(filePath))
  })
  return new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady)
    server.listen(port, '127.0.0.1', () => resolveReady(server))
  })
}

function buildSplitAndUnsplit(scratch: string) {
  const splitDir = join(scratch, 'dist-split')
  const unsplitDir = join(scratch, 'dist-unsplit')
  const built = spawnSync('pnpm', ['exec', 'vp', 'build', '--outDir', splitDir], {
    cwd: ROOT,
    stdio: 'pipe',
    encoding: 'utf8',
    timeout: 300_000,
  })
  if (built.status !== 0) {
    throw new Error(`vp build failed (${built.status}): ${(built.stderr || built.stdout).slice(-1200)}`)
  }
  const splitHtml = readFileSync(join(splitDir, 'index.html'), 'utf8')
  const splitSizes = firstScreenSizes(splitDir, splitHtml)
  const splitTotal = splitSizes.reduce((sum, item) => sum + item.bytes, 0)

  // Construct unsplit bundle: copy dist-split and eagerly load all non-worker lazy JS/CSS chunks on first screen
  cpSync(splitDir, unsplitDir, { recursive: true })
  const already = new Set(splitSizes.map((item) => item.file))
  const assetFiles = readdirSync(join(unsplitDir, 'assets')).sort()
  const lazyCss: string[] = []
  const lazyJs: string[] = []
  for (const name of assetFiles) {
    const rel = `assets/${name}`
    if (already.has(rel)) continue
    if (name.endsWith('.css')) lazyCss.push(rel)
    else if (name.endsWith('.js') && !/worker/i.test(name)) lazyJs.push(rel)
  }

  const unsplitHtml = buildUnsplitHtml(splitHtml, lazyCss, lazyJs)
  writeFileSync(join(unsplitDir, 'index.html'), unsplitHtml, 'utf8')

  const unsplitAssets = [...already, ...lazyCss, ...lazyJs]
  const unsplitTotal = unsplitAssets.reduce((sum, rel) => sum + gzipSync(readFileSync(join(unsplitDir, rel))).length, 0)

  return {
    splitDir,
    unsplitDir,
    splitMeta: { firstScreenAssetsCount: splitSizes.length, firstScreenGzipBytes: splitTotal },
    unsplitMeta: {
      firstScreenAssetsCount: unsplitAssets.length,
      firstScreenGzipBytes: unsplitTotal,
      addedLazyAssets: lazyCss.length + lazyJs.length,
    },
  }
}

async function waitEndpoint(url: string, label: string, maxTries = 150) {
  for (let i = 0; i < maxTries; i++) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await sleep(300)
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`)
}

async function cdpMetrics(cdp: CDPSession) {
  const { metrics } = await cdp.send('Performance.getMetrics')
  const get = (name: string) => metrics.find((m) => m.name === name)?.value ?? 0
  return {
    task: get('TaskDuration'),
    script: get('ScriptDuration'),
    heap: get('JSHeapUsedSize'),
  }
}

type ArmConfig = {
  arm: UiAblationArmId
  description: string
  bundleMode: 'split' | 'unsplit'
}

const ARMS: ArmConfig[] = [
  { arm: 'baseline', description: 'All 5 optimizations active (split production bundle)', bundleMode: 'split' },
  {
    arm: 'no_composited_demote',
    description: 'Demote composited translate/opacity to layout left/marginLeft and strip will-change',
    bundleMode: 'split',
  },
  {
    arm: 'no_animations',
    description: 'Disable WAAPI animations and CSS transitions/animations completely',
    bundleMode: 'split',
  },
  {
    arm: 'no_push_batching',
    description: 'Disable orderBook throttle and bypass app rAF push coalescing (immediate per-push dispatch)',
    bundleMode: 'split',
  },
  {
    arm: 'no_virtual_list',
    description: 'Disable row budget / virtual-list clipping so full board/table rows mount simultaneously',
    bundleMode: 'split',
  },
  {
    arm: 'no_css_token_layers',
    description: 'Flatten multi-layer CSS custom property var() indirection into concrete static values',
    bundleMode: 'split',
  },
  {
    arm: 'no_code_splitting',
    description: 'Disable first-screen code-splitting (eagerly load all lazy JS & CSS chunks on initial load)',
    bundleMode: 'unsplit',
  },
]

function installPageHarness(arm: string) {
  const nativeRAF = window.requestAnimationFrame.bind(window)
  const nativeCAF = window.cancelAnimationFrame.bind(window)
  const nativeAnimate = Element.prototype.animate

  const state = {
    arm,
    running: false,
    lastFrame: 0,
    frames: [] as number[],
    longTasks: [] as number[],
    loaf: [] as number[],
    clickLatencies: [] as number[],
    wsLiveFramesReceived: 0,
    wsFramesReplayed: 0,
    rafCallsUnbatched: 0,
    waapiAnimationsIntercepted: 0,
    cssVarsFlattened: 0,
    cssTokenMaxDepth: 0,
    replayTimer: 0 as number | ReturnType<typeof setInterval>,
  }

  // 1. Frame interval collector using native unpatched rAF
  const tick = (now: number) => {
    if (!state.running) return
    if (state.lastFrame > 0) state.frames.push(now - state.lastFrame)
    state.lastFrame = now
    nativeRAF(tick)
  }

  // 2. LongTask & LongAnimationFrame observers
  try {
    new PerformanceObserver((list) => {
      if (!state.running) return
      for (const entry of list.getEntries()) state.longTasks.push(entry.duration)
    }).observe({ type: 'longtask', buffered: false })
  } catch {
    // unsupported
  }
  try {
    new PerformanceObserver((list) => {
      if (!state.running) return
      for (const entry of list.getEntries()) state.loaf.push(entry.duration)
    }).observe({ type: 'long-animation-frame', buffered: false })
  } catch {
    // unsupported
  }

  // 3. Push-batching ablation: bypass app rAF coalescing (immediate 0ms timer per app rAF call)
  if (arm === 'no_push_batching') {
    const timers = new Map<number, ReturnType<typeof setTimeout>>()
    let nextId = 1
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      state.rafCallsUnbatched++
      const id = nextId++
      const t = setTimeout(() => {
        timers.delete(id)
        cb(performance.now())
      }, 0)
      timers.set(id, t)
      return id
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = ((id: number) => {
      const t = timers.get(id)
      if (t !== undefined) {
        clearTimeout(t)
        timers.delete(id)
      }
      nativeCAF(id)
    }) as typeof window.cancelAnimationFrame
  }

  // 4. Composited animation ablation
  if (arm === 'no_composited_demote') {
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      state.waapiAnimationsIntercepted++
      if (Array.isArray(keyframes)) {
        const demoted = keyframes.map((kf) => {
          const copy: Record<string, unknown> = { ...kf }
          if ('translate' in copy && typeof copy.translate === 'string') {
            const x = Number.parseFloat(copy.translate) || 0
            delete copy.translate
            copy.marginLeft = `${x}px`
          }
          if ('scale' in copy) {
            delete copy.scale
            copy.paddingTop = '2px'
          }
          return copy as Keyframe
        })
        return nativeAnimate.call(this, demoted, options)
      }
      return nativeAnimate.call(this, keyframes, options)
    }
  } else if (arm === 'no_animations') {
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      state.waapiAnimationsIntercepted++
      const opts = typeof options === 'number' ? { duration: 0 } : { ...options, duration: 0, delay: 0 }
      return nativeAnimate.call(this, keyframes, opts)
    }
  } else {
    Element.prototype.animate = function (
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      state.waapiAnimationsIntercepted++
      return nativeAnimate.call(this, keyframes, options)
    }
  }

  // 5. High-frequency market push amplifier on live /ws WebSocket
  type CapturedSocket = {
    ws: WebSocket
    listeners: Set<(ev: MessageEvent) => void>
    templates: { kind: string; payload: string }[]
  }
  const captured: CapturedSocket[] = []
  const NativeWS = window.WebSocket
  window.WebSocket = class extends NativeWS {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      const entry: CapturedSocket = { ws: this, listeners: new Set(), templates: [] }
      captured.push(entry)
      const origAdd = this.addEventListener.bind(this)
      this.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: unknown) => {
        if (type === 'message' && typeof listener === 'function') {
          entry.listeners.add(listener as (ev: MessageEvent) => void)
        }
        return origAdd(type, listener, opts as AddEventListenerOptions)
      }) as typeof this.addEventListener

      origAdd('message', (ev: Event) => {
        const msg = ev as MessageEvent
        if (typeof msg.data !== 'string') return
        if (state.running) state.wsLiveFramesReceived++
        const text = msg.data
        if (text.includes('"bids"') || text.includes('"asks"') || text.includes('"depth"')) {
          if (entry.templates.filter((t) => t.kind === 'depth').length < 4) {
            entry.templates.push({ kind: 'depth', payload: text })
          }
        } else if (text.includes('"close"') && text.includes('"open"')) {
          if (entry.templates.filter((t) => t.kind === 'bar').length < 4) {
            entry.templates.push({ kind: 'bar', payload: text })
          }
        } else if (text.includes('"price"') && text.includes('"size"')) {
          if (entry.templates.filter((t) => t.kind === 'trade').length < 4) {
            entry.templates.push({ kind: 'trade', payload: text })
          }
        }
      })
    }
  } as typeof WebSocket

  // 6. Virtual list ablation hook (before DOM mounts)
  if (arm === 'no_virtual_list') {
    const origRect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () {
      const rect = origRect.call(this)
      if (
        this.classList?.contains('k-grid-scroll') ||
        this.classList?.contains('kc-board-tile-body') ||
        this.classList?.contains('kc-logs-scroll')
      ) {
        return new DOMRect(rect.x, rect.y, rect.width, Math.max(rect.height, 8000))
      }
      return rect
    }
    const clientHeightDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')
    if (clientHeightDesc?.get) {
      const origGet = clientHeightDesc.get
      Object.defineProperty(Element.prototype, 'clientHeight', {
        configurable: true,
        get() {
          const el = this as Element
          if (
            el.classList?.contains('k-grid-scroll') ||
            el.classList?.contains('kc-board-tile-body') ||
            el.classList?.contains('kc-logs-scroll')
          ) {
            return Math.max(origGet.call(el) as number, 8000)
          }
          return origGet.call(el)
        },
      })
    }
  }

  // Track real pointer click -> next rendered frame latency
  window.addEventListener(
    'pointerdown',
    () => {
      if (!state.running) return
      const t0 = performance.now()
      nativeRAF(() => {
        nativeRAF(() => {
          state.clickLatencies.push(performance.now() - t0)
        })
      })
    },
    true,
  )

  const flattenCssTokens = () => {
    const rootStyle = getComputedStyle(document.documentElement)
    const rawVars = new Map<string, string>()
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSStyleRule) {
          for (const prop of Array.from(rule.style)) {
            if (prop.startsWith('--')) rawVars.set(prop, rule.style.getPropertyValue(prop).trim())
          }
        }
      }
    }
    // Measure max var() chain depth across :root variables
    const depthOf = (name: string, seen = new Set<string>()): number => {
      if (seen.has(name)) return 0
      const raw = rawVars.get(name)
      if (!raw || !raw.includes('var(')) return 1
      seen.add(name)
      let best = 1
      for (const m of raw.matchAll(/var\(\s*(--[\w-]+)/g)) {
        best = Math.max(best, 1 + depthOf(m[1]!, new Set(seen)))
      }
      return best
    }
    let maxDepth = 0
    for (const key of rawVars.keys()) maxDepth = Math.max(maxDepth, depthOf(key))
    state.cssTokenMaxDepth = maxDepth

    if (arm !== 'no_css_token_layers') return

    const resolveVars = (val: string): string => {
      let cur = val
      for (let pass = 0; pass < 6 && cur.includes('var('); pass++) {
        cur = cur.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/g, (_all, name: string, fallback?: string) => {
          const resolved = rootStyle.getPropertyValue(name).trim()
          return resolved || (fallback ? fallback.trim() : '')
        })
      }
      return cur
    }

    let flattened = 0
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSStyleRule)) continue
        for (const prop of Array.from(rule.style)) {
          if (prop.startsWith('--')) continue
          const val = rule.style.getPropertyValue(prop)
          if (!val.includes('var(')) continue
          const resolved = resolveVars(val)
          if (resolved && !resolved.includes('var(')) {
            rule.style.setProperty(prop, resolved, rule.style.getPropertyPriority(prop))
            flattened++
          }
        }
      }
    }
    state.cssVarsFlattened = flattened
  }

  const applyArmStyles = () => {
    const styleEl = document.createElement('style')
    styleEl.id = 'katana-ablation-style'
    if (arm === 'no_composited_demote') {
      styleEl.textContent = '* { will-change: auto !important; contain: none !important; isolation: auto !important; }'
    } else if (arm === 'no_animations') {
      styleEl.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }'
    } else if (arm === 'no_virtual_list') {
      styleEl.textContent = '.k-grid-scroll, .kc-board-tile-body { max-height: none !important; }'
    }
    if (styleEl.textContent) document.head.appendChild(styleEl)
    flattenCssTokens()
  }

  let seq = 0
  const startPush = (hz: number) => {
    const intervalMs = Math.max(5, Math.round(1000 / hz))
    state.replayTimer = setInterval(() => {
      if (!state.running) return
      seq++
      for (const entry of captured) {
        if (entry.ws.readyState !== NativeWS.OPEN || entry.templates.length === 0) continue
        const tpl = entry.templates[seq % entry.templates.length]!
        // Perturb numeric price/size slightly so parsers & React diffs treat every frame as live data
        const bump = ((seq % 7) - 3) * 0.1
        const payload = tpl.payload.replace(/"size":(\d+(?:\.\d+)?)/g, (_m, n: string) => {
          const v = Math.max(0.01, Number(n) + Math.abs(bump) + 0.01)
          return `"size":${v.toFixed(2)}`
        })
        const ev = new MessageEvent('message', { data: payload })
        if (typeof entry.ws.onmessage === 'function') entry.ws.onmessage(ev)
        for (const fn of entry.listeners) fn(ev)
        state.wsFramesReplayed++
      }
    }, intervalMs)
  }

  ;(window as unknown as Record<string, unknown>).__ablation = {
    applyArmStyles,
    begin(hz: number) {
      state.frames = []
      state.longTasks = []
      state.loaf = []
      state.clickLatencies = []
      state.wsLiveFramesReceived = 0
      state.wsFramesReplayed = 0
      state.lastFrame = 0
      state.running = true
      nativeRAF(tick)
      startPush(hz)
    },
    end() {
      state.running = false
      clearInterval(state.replayTimer)
      const all = document.querySelectorAll('*')
      return {
        frames: state.frames,
        longTasks: state.longTasks,
        loaf: state.loaf,
        clickLatencies: state.clickLatencies,
        domNodes: all.length,
        mountedRows: document.querySelectorAll('[data-row], tr, .kc-book-row').length,
        canvases: document.querySelectorAll('canvas').length,
        wsFramesReplayed: state.wsFramesReplayed,
        wsLiveFramesReceived: state.wsLiveFramesReceived,
        rafCallsUnbatched: state.rafCallsUnbatched,
        waapiAnimationsIntercepted: state.waapiAnimationsIntercepted,
        cssVarsFlattened: state.cssVarsFlattened,
        cssTokenMaxDepth: state.cssTokenMaxDepth,
      }
    },
  }
}

async function captureBoardConfig(page: Page): Promise<string> {
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '从模板新建…' }).click()
  const cards = page.getByRole('dialog', { name: '模板库' }).getByRole('list', { name: '模板' })
  const btn = cards.getByRole('button', { name: /A 股复盘|盘前盘中盘后/ }).first()
  await btn.click()
  await page.locator('.kc-board-page').first().waitFor({ timeout: 30_000 })
  const boardValue = await page.evaluate(() => {
    const win = window as unknown as { katana: { connect: (a: unknown) => { describe: () => unknown } } }
    const k = win.katana.connect({
      kind: 'script',
      name: 'bench',
    })
    const desc = k.describe() as {
      panels?: { kind: string; settings?: Record<string, unknown> }[]
      workspaces?: { panels?: { kind: string; settings?: Record<string, unknown> }[] }[]
    }
    const list = desc.panels ?? desc.workspaces?.flatMap((w) => w.panels ?? []) ?? []
    const found = list.find((p) => p.kind === 'analysis' && typeof p.settings?.board === 'string')
    return (found?.settings?.board as string | undefined) ?? ''
  })
  return boardValue
}

async function setupThreePanels(page: Page, boardJson: string, disableOrderBookThrottle: boolean) {
  const result = await page.evaluate(
    async ({ symbol, boardJsonValue, unthrottled }) => {
      const katana = (
        window as unknown as {
          katana: {
            connect: (a: unknown) => {
              setWorkspace: (opts: unknown) => { ok: boolean; ids?: string[]; error?: unknown }
              exec: (id: string, cmd: unknown) => { ok: boolean; status?: unknown }
            }
          }
        }
      ).katana.connect({ kind: 'script', name: 'bench' })
      const layout = {
        split: 'row',
        ratio: 0.32,
        children: [
          { panels: [{ kind: 'chart', symbol }] },
          {
            split: 'row',
            ratio: 0.62,
            children: [{ panels: [{ kind: 'analysis' }] }, { panels: [{ kind: 'orderBook', symbol }] }],
          },
        ],
      }
      const made = katana.setWorkspace({ layout })
      if (!made.ok || !made.ids || made.ids.length < 3) return { ok: false, made }
      const [chartId, boardId, bookId] = made.ids
      katana.exec(chartId!, { type: 'set', key: 'barType', value: 'time' })
      katana.exec(chartId!, { type: 'set', key: 'timeframe', value: 'M1' })
      if (boardJsonValue) {
        try {
          const parsed = JSON.parse(boardJsonValue) as Record<string, unknown>
          parsed.page = 1
          parsed.pagePicked = true
          katana.exec(boardId!, { type: 'set', key: 'board', value: JSON.stringify(parsed) })
        } catch {
          katana.exec(boardId!, { type: 'set', key: 'board', value: boardJsonValue })
        }
      }
      if (unthrottled) {
        katana.exec(bookId!, { type: 'set', key: 'updateMs', value: 0 })
      }
      await new Promise((done) => setTimeout(done, 2500))
      const now = Date.now()
      katana.exec(chartId!, { type: 'showRange', symbol, from: now - 145 * 60_000, to: now })
      return { ok: true, ids: made.ids }
    },
    { symbol: SYMBOL, boardJsonValue: boardJson, unthrottled: disableOrderBookThrottle },
  )
  if (!result.ok) throw new Error(`Failed to open 3-panel workspace: ${JSON.stringify(result)}`)
}

async function runSingleArm(
  browser: Browser,
  config: ArmConfig,
  appUrl: string,
  bundleMeta: { firstScreenAssetsCount: number; firstScreenGzipBytes: number },
  boardJson: string,
  opts: { replayHz: number; warmupSeconds: number; measureSeconds: number; clicksPerArm: number },
): Promise<UiArmResult> {
  const loadBefore = loadavg()[0] ?? 0
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
  await context.addInitScript(() => {
    localStorage.setItem(
      'katana.console.prefs.v1',
      JSON.stringify({
        workspaceTourDone: true,
        agentPermissions: {
          version: 1,
          agents: {
            'script:bench': {
              name: 'bench',
              kind: 'script',
              levels: { panels: 'allow', watch: 'allow' },
              scope: 'all',
              createdAt: 1,
            },
          },
        },
      }),
    )
  })
  await context.addInitScript(installPageHarness, config.arm)

  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')

  const navStart = performance.now()
  await page.goto(appUrl, { waitUntil: 'load', timeout: 60_000 })
  const enterBtn = page.getByRole('button', { name: /进入工作台|Enter workspace/ })
  const simBtn = page.getByRole('button', { name: '连接模拟行情' })
  // Wait for either gate button or workspace ready
  for (let i = 0; i < 60; i++) {
    if (await simBtn.isVisible().catch(() => false)) break
    if (await enterBtn.isVisible().catch(() => false)) {
      await enterBtn.click()
      break
    }
    if (
      await page
        .getByText('已连接本机服务')
        .isVisible()
        .catch(() => false)
    )
      break
    await sleep(250)
  }
  const coldLoadMs = performance.now() - navStart

  if (await simBtn.isVisible().catch(() => false)) {
    await simBtn.click()
  }
  await page.getByText('已连接本机服务').waitFor({ timeout: 30_000 })

  let resolvedBoardJson = boardJson
  if (!resolvedBoardJson) {
    resolvedBoardJson = await captureBoardConfig(page)
  }

  await setupThreePanels(page, resolvedBoardJson, config.arm === 'no_push_batching')
  await sleep(opts.warmupSeconds * 1000)

  // Apply post-load CSS flattening / animation styles
  await page.evaluate(() => {
    ;(window as unknown as { __ablation: { applyArmStyles: () => void } }).__ablation.applyArmStyles()
  })
  await sleep(400)

  const readPanelTexts = () =>
    page.evaluate(() => Array.from(document.querySelectorAll('.kc-panel')).map((el) => el.textContent ?? ''))
  const textsBefore = await readPanelTexts()

  const before = await cdpMetrics(cdp)
  let heapPeak = before.heap

  await page.evaluate((hz) => {
    ;(window as unknown as { __ablation: { begin: (h: number) => void } }).__ablation.begin(hz)
  }, opts.replayHz)

  const t0 = performance.now()
  const tabLabels = ['盘中', '主线', '盘后', '盘前']
  const clickIntervalMs = Math.floor((opts.measureSeconds * 1000) / Math.max(1, opts.clicksPerArm))

  for (let c = 0; c < opts.clicksPerArm; c++) {
    const label = tabLabels[c % tabLabels.length]!
    const tab = page.getByRole('tab', { name: label }).first()
    if (await tab.isVisible().catch(() => false)) {
      await tab.click({ timeout: 3000 }).catch(() => {})
    } else {
      const panel = page.locator('.kc-panel').nth(c % 3)
      await panel.click({ position: { x: 40, y: 40 }, timeout: 2000 }).catch(() => {})
    }
    const elapsed = performance.now() - t0
    const nextTarget = (c + 1) * clickIntervalMs
    if (nextTarget > elapsed) await sleep(nextTarget - elapsed)
    const cur = await cdpMetrics(cdp)
    if (cur.heap > heapPeak) heapPeak = cur.heap
  }

  const remainingMs = opts.measureSeconds * 1000 - (performance.now() - t0)
  if (remainingMs > 0) await sleep(remainingMs)

  const measureSeconds = (performance.now() - t0) / 1000
  const collected = await page.evaluate(() =>
    (
      window as unknown as {
        __ablation: {
          end: () => {
            frames: number[]
            longTasks: number[]
            loaf: number[]
            clickLatencies: number[]
            domNodes: number
            mountedRows: number
            canvases: number
            wsFramesReplayed: number
            wsLiveFramesReceived: number
            rafCallsUnbatched: number
            waapiAnimationsIntercepted: number
            cssVarsFlattened: number
            cssTokenMaxDepth: number
          }
        }
      }
    ).__ablation.end(),
  )
  const after = await cdpMetrics(cdp)
  if (after.heap > heapPeak) heapPeak = after.heap
  const textsAfter = await readPanelTexts()
  const loadAfter = loadavg()[0] ?? 0
  await context.close()

  const sortedFrames = [...collected.frames].sort((a, b) => a - b)
  const sortedClicks = [...collected.clickLatencies].sort((a, b) => a - b)
  const longTaskTotalMs = collected.longTasks.reduce((sum, v) => sum + v, 0)
  const loafTotalMs = collected.loaf.reduce((sum, v) => sum + v, 0)

  return {
    arm: config.arm,
    description: config.description,
    bundleMode: config.bundleMode,
    firstScreenAssetsCount: bundleMeta.firstScreenAssetsCount,
    firstScreenGzipBytes: bundleMeta.firstScreenGzipBytes,
    coldLoadMs: round(coldLoadMs, 1),
    measureSeconds: round(measureSeconds, 2),
    loadBefore: round(loadBefore, 2),
    loadAfter: round(loadAfter, 2),
    longTaskCount: collected.longTasks.length,
    longTaskTotalMs: round(longTaskTotalMs, 1),
    longTaskMaxMs: round(Math.max(0, ...collected.longTasks), 1),
    loafCount: collected.loaf.length,
    loafTotalMs: round(loafTotalMs, 1),
    loafMaxMs: round(Math.max(0, ...collected.loaf), 1),
    totalFrames: sortedFrames.length,
    droppedFramesOver33ms: sortedFrames.filter((v) => v > 33.33).length,
    jankFramesOver20ms: sortedFrames.filter((v) => v > 20).length,
    frameP50Ms: round(percentile(sortedFrames, 0.5), 2),
    frameP95Ms: round(percentile(sortedFrames, 0.95), 2),
    frameMaxMs: round(sortedFrames.at(-1) ?? 0, 2),
    clickSamples: sortedClicks.length,
    clickToPaintP50Ms: round(percentile(sortedClicks, 0.5), 2),
    clickToPaintP95Ms: round(percentile(sortedClicks, 0.95), 2),
    clickToPaintMaxMs: round(sortedClicks.at(-1) ?? 0, 2),
    taskMsPerSecond: round(((after.task - before.task) / measureSeconds) * 1000, 1),
    scriptMsPerSecond: round(((after.script - before.script) / measureSeconds) * 1000, 1),
    jsHeapStartMB: round(before.heap / 2 ** 20, 2),
    jsHeapPeakMB: round(heapPeak / 2 ** 20, 2),
    jsHeapEndMB: round(after.heap / 2 ** 20, 2),
    manipulationCheck: {
      domNodes: collected.domNodes,
      mountedRows: collected.mountedRows,
      canvases: collected.canvases,
      wsFramesReplayed: collected.wsFramesReplayed,
      wsLiveFramesReceived: collected.wsLiveFramesReceived,
      rafCallsUnbatched: collected.rafCallsUnbatched,
      waapiAnimationsIntercepted: collected.waapiAnimationsIntercepted,
      cssVarsFlattened: collected.cssVarsFlattened,
      cssTokenMaxDepth: collected.cssTokenMaxDepth,
      panelsPresent: textsBefore.length,
      panelsChanged: textsAfter.filter((t, i) => t !== textsBefore[i]).length,
    },
    errors: errors.slice(0, 5),
  }
}

export async function runUiAblation(options?: {
  replayHz?: number
  warmupSeconds?: number
  measureSeconds?: number
  clicksPerArm?: number
}): Promise<UiAblationReport> {
  const replayHz = options?.replayHz ?? 100
  const warmupSeconds = options?.warmupSeconds ?? 4
  const measureSeconds = options?.measureSeconds ?? 12
  const clicksPerArm = options?.clicksPerArm ?? 16

  const scratch = mkdtempSync(join(tmpdir(), 'katana-ui-ablation-'))
  const children: ChildProcess[] = []
  const servers: Server[] = []
  const stopAll = () => {
    for (const server of servers) {
      try {
        server.close()
      } catch {
        // already closed
      }
    }
    for (const child of children) {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGTERM')
      } catch {
        // already exited
      }
    }
  }

  try {
    const built = buildSplitAndUnsplit(scratch)
    const ports = await findFreePorts(5540)
    const handoff = join(scratch, 'service.json')
    const serviceLog = join(scratch, 'service.log')

    const spawnDetached = (cmd: string, args: string[], env: Record<string, string | undefined>, logFile?: string) => {
      const fd = logFile ? openSync(logFile, 'a') : 'ignore'
      const child = spawn(cmd, args, {
        cwd: ROOT,
        env: { ...process.env, ...env },
        stdio: ['ignore', fd, fd],
        detached: true,
      })
      children.push(child)
      return child
    }

    spawnDetached(
      'pnpm',
      ['dev:service'],
      {
        KATANA_SERVICE_PORT: String(ports.servicePort),
        KATANA_SERVICE_ORIGINS: `http://127.0.0.1:${ports.splitPort},http://127.0.0.1:${ports.unsplitPort}`,
        KATANA_SERVICE_HANDOFF: handoff,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
        KATANA_MACRO: 'off',
      },
      serviceLog,
    )

    // Serve exact vp build artifacts directly via native node:http + /__katana/service handoff
    // to eliminate concurrent `vp preview` startup races on CI and dev machines.
    const splitServer = await startBundleServer(built.splitDir, ports.splitPort, handoff)
    const unsplitServer = await startBundleServer(built.unsplitDir, ports.unsplitPort, handoff)
    servers.push(splitServer, unsplitServer)

    const splitOrigin = `http://127.0.0.1:${ports.splitPort}`
    const unsplitOrigin = `http://127.0.0.1:${ports.unsplitPort}`
    try {
      await waitEndpoint(`${splitOrigin}/__katana/service`, 'split bundle + service')
      await waitEndpoint(`${unsplitOrigin}/__katana/service`, 'unsplit bundle + service')
    } catch (err) {
      const tail = existsSync(serviceLog) ? readFileSync(serviceLog, 'utf8').slice(-800) : '(no service log)'
      throw new Error(`${err instanceof Error ? err.message : String(err)}\nservice.log tail:\n${tail}`)
    }

    const browser = await chromium.launch()
    try {
      // Capture canonical cn-review board config once via the real template UI
      const probeCtx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
      await probeCtx.addInitScript(() => {
        localStorage.setItem(
          'katana.console.prefs.v1',
          JSON.stringify({
            workspaceTourDone: true,
            agentPermissions: {
              version: 1,
              agents: {
                'script:bench': {
                  name: 'bench',
                  kind: 'script',
                  levels: { panels: 'allow', watch: 'allow' },
                  scope: 'all',
                  createdAt: 1,
                },
              },
            },
          }),
        )
      })
      const probePage = await probeCtx.newPage()
      await probePage.goto(splitOrigin, { waitUntil: 'load', timeout: 60_000 })
      const enter = probePage.getByRole('button', { name: /进入工作台|Enter workspace/ })
      const sim = probePage.getByRole('button', { name: '连接模拟行情' })
      for (let i = 0; i < 60; i++) {
        if (await sim.isVisible().catch(() => false)) break
        if (await enter.isVisible().catch(() => false)) {
          await enter.click()
          break
        }
        if (
          await probePage
            .getByText('已连接本机服务')
            .isVisible()
            .catch(() => false)
        )
          break
        await sleep(250)
      }
      if (await sim.isVisible().catch(() => false)) await sim.click()
      await probePage.getByText('已连接本机服务').waitFor({ timeout: 30_000 })
      const boardJson = await captureBoardConfig(probePage)
      await probeCtx.close()

      const arms: UiArmResult[] = []
      for (const config of ARMS) {
        const url = config.bundleMode === 'split' ? splitOrigin : unsplitOrigin
        const meta = config.bundleMode === 'split' ? built.splitMeta : built.unsplitMeta
        const res = await runSingleArm(browser, config, url, meta, boardJson, {
          replayHz,
          warmupSeconds,
          measureSeconds,
          clicksPerArm,
        })
        arms.push(res)
      }

      return {
        generatedAtUtc: new Date().toISOString(),
        viewport: { width: 1600, height: 900, dpr: 1 },
        pushConfig: { replayHz, measureSeconds, warmupSeconds, clicksPerArm },
        bundles: { split: built.splitMeta, unsplit: built.unsplitMeta },
        arms,
      }
    } finally {
      await browser.close()
    }
  } finally {
    stopAll()
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  console.log(JSON.stringify(await runUiAblation(), null, 2))
}
