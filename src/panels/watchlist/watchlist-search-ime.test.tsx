// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser, type Locator, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 看盘 / 自选四处 SearchField 迁移后的中文输入法（IME）组字回归测试（Refs XartLab/KatanaUI#585）：
// 覆盖 isComposing 与 WebKit/Safari keyCode=229 两种组字信号，验证 WatchlistBody / BoardLibrary / ToolMenu / LimitDeskView
// 在组字期间不误触提交、清空、关抽屉或跳焦，组字结束后快捷键与清空回焦行为完整保留。
const fixture = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import { activateLocale, i18n } from '/src/i18n/i18n.ts'
import { WatchlistBody } from '/src/panels/watchlist/WatchlistBody.tsx'
import { watchlistSpec } from '/src/panels/watchlist/spec.tsx'
import { resolveSettings } from '/src/panels/kit/config.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { DEFAULT_WATCHLISTS } from '/src/panels/kit/symbol/watchlists.ts'
import { createStockPreview } from '/src/panels/kit/symbol/stock-preview.ts'
import { BoardLibrary } from '/src/panels/analysis/BoardLibrary.tsx'
import { ToolMenu } from '/src/panels/analysis/ToolMenu.tsx'
import { LimitDeskView } from '/src/analysis/adapters/LimitDeskView.tsx'
import { limitDeskStocks } from '/src/analysis/limit-desk-data.ts'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const events = {
  boardClosed: 0,
  toolPicked: [],
  toolMenuClosed: 0,
}
window.__watchImeEvents = events

function makeWatchlistController() {
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  const ctrl = createConsoleController({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  })
  ctrl.store.setState((s) => ({
    ...s,
    prefs: {
      ...s.prefs,
      watchlists: [
        {
          ...DEFAULT_WATCHLISTS[0],
          items: [
            { type: 'symbol', ref: '600519.XSHG' },
            { type: 'symbol', ref: '000858.XSHE' },
          ],
          sort: null,
        },
      ],
    },
  }))
  return ctrl
}

function WatchlistCase() {
  const ctrl = makeWatchlistController()
  const host = {
    store: ctrl.store,
    watchlistAction: () => ({ ok: true }),
    updatePrefs: () => {},
    stockPreview: createStockPreview(),
  }
  const ctx = {
    spec: watchlistSpec,
    settings: resolveSettings(watchlistSpec, {filtersOpen:true}),
    instance: { id: 'wl1', config: { columns: [] }, group: 'A', symbol: '600519.XSHG' },
    openDialog: () => {},
    dispatch: () => {},
  }
  return h(PanelHostContext, { value: host }, h(WatchlistBody, { ctx }))
}

function BoardLibraryCase() {
  const [open, setOpen] = useState(true)
  if (!open) return null
  return h(BoardLibrary, {
    used: new Set(['cn-limit-desk']),
    onAdd: () => {},
    onClose: () => {
      setOpen(false)
      events.boardClosed += 1
    },
  })
}

function ToolMenuCase() {
  const [open, setOpen] = useState(true)
  const rows = [
    { id: 'cn-limit-desk', name: '题材涨停', checked: true, onSelect: () => events.toolPicked.push('cn-limit-desk') },
    { id: 'cn-dragon-tiger', name: '龙虎榜', checked: false, onSelect: () => events.toolPicked.push('cn-dragon-tiger') },
    { id: 'cn-market-breadth', name: '涨跌分布', checked: false, onSelect: () => events.toolPicked.push('cn-market-breadth') },
  ]
  return h(
    DropdownMenu,
    {
      open,
      onOpenChange: (next) => {
        setOpen(next)
        if (!next) events.toolMenuClosed += 1
      },
    },
    h(DropdownMenuTrigger, { asChild: true }, h('button', { type: 'button' }, '工具')),
    h(
      DropdownMenuContent,
      { role: 'presentation' },
      h(ToolMenu, { rows, market: 'cn', before: [], after: [], label: '分析工具' }),
    ),
  )
}

function LimitDeskCase() {
  const [query, setQuery] = useState('')
  const at = (hh, mm) => Date.parse('2026-09-30T' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':00+08:00')
  const stocks = limitDeskStocks({
    limitUp: [
      { symbol: '600519.XSHG', name: '贵州茅台', streak: 2, firstSealedAt: at(9, 35), lastSealedAt: null, breaks: 0 },
      { symbol: '000858.XSHE', name: '五粮液', streak: 1, firstSealedAt: at(10, 12), lastSealedAt: null, breaks: 1 },
    ],
    reasons: [
      { symbol: '600519.XSHG', reasons: '消费复苏+白酒龙头' },
      { symbol: '000858.XSHE', reasons: '消费复苏+白酒' },
    ],
    broken: [],
  })
  return h(LimitDeskView, {
    stocks,
    asOf: at(15, 0),
    sort: 'count',
    query,
    onQuery: setQuery,
    clock: (time) => new Date(time + 8 * 3_600_000).toISOString().slice(11, 19),
  })
}

const name = location.hash.slice(1) || 'watchlist'
activateLocale('zh-CN').then(() => {
  const map = {
    watchlist: WatchlistCase,
    board: BoardLibraryCase,
    toolmenu: ToolMenuCase,
    limitdesk: LimitDeskCase,
  }
  const Comp = map[name] ?? WatchlistCase
  createRoot(document.getElementById('root')).render(h(I18nProvider, { i18n }, h(Comp)))
})
`

interface WatchImeEvents {
  boardClosed: number
  toolPicked: string[]
  toolMenuClosed: number
}

function readEvents(page: Page): Promise<WatchImeEvents> {
  return page.evaluate(() => Reflect.get(window, '__watchImeEvents') as WatchImeEvents)
}

let server: ViteDevServer
let browser: Browser
let origin: string

async function sendImeKeys(input: Locator, keys: readonly string[], mode: 'isComposing' | 'keyCode229'): Promise<void> {
  await input.evaluate(
    (el, { keys: list, mode: m }) => {
      el.focus()
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'zhong' }))
      for (const key of list) {
        const init: KeyboardEventInit = {
          key,
          bubbles: true,
          cancelable: true,
          isComposing: m === 'isComposing',
        }
        const ev = new KeyboardEvent('keydown', init)
        if (m === 'keyCode229') {
          Object.defineProperty(ev, 'keyCode', { value: 229 })
          Object.defineProperty(ev, 'which', { value: 229 })
        }
        el.dispatchEvent(ev)
      }
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中' }))
    },
    { keys, mode },
  )
}

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-watchlist-search-ime-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'watchlist-search-ime-test-fixture',
        resolveId: (id) => (id === '/__watchlist_search_ime_test__.js' ? '\0watchlist-search-ime-test.js' : undefined),
        load: (id) => (id === '\0watchlist-search-ime-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__watchlist_search_ime_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__watchlist_search_ime_test__',
                '<div id="root"></div><script type="module" src="/__watchlist_search_ime_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__watchlist_search_ime_test__#watchlist')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

describe('看盘 / 自选四处 SearchField 迁移后的中文输入法组字与键盘行为', () => {
  it('WatchlistBody：组字期间不误清空或跳表，结束后 ArrowDown 进表、Escape 清空、清空钮回焦', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__watchlist_search_ime_test__#watchlist`)
      const input = page.getByRole('searchbox')
      await input.fill('600519')
      await expectPage(input).toHaveValue('600519')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('600519')
        await expectPage(input).toBeFocused()
      }

      await input.press('ArrowDown')
      await expectPage(input).not.toBeFocused()
      await input.focus()
      await input.press('Escape')
      await expectPage(input).toHaveValue('')

      await input.fill('600519')
      await page.getByRole('button', { name: '清空搜索' }).click()
      await expectPage(input).toHaveValue('')
      await expectPage(input).toBeFocused()
    } finally {
      await page.close()
    }
  }, 60_000)

  it('BoardLibrary：组字期间不误清空、跳焦或关闭抽屉，结束后第一次 Escape 清空不关、第二次 Escape 关闭', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__watchlist_search_ime_test__#board`)
      const input = page.getByRole('searchbox', { name: '搜索组件' })
      await expectPage(input).toBeFocused()
      await input.fill('涨停')
      await expectPage(input).toHaveValue('涨停')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('涨停')
        await expectPage(input).toBeFocused()
        await expectPage.poll(async () => (await readEvents(page)).boardClosed).toBe(0)
      }

      await input.press('ArrowDown')
      await expectPage(input).not.toBeFocused()
      await input.focus()

      // 第一次 Escape 只清空搜索词不关抽屉
      await input.press('Escape')
      await expectPage(input).toHaveValue('')
      await expectPage.poll(async () => (await readEvents(page)).boardClosed).toBe(0)

      // 第二次 Escape 在空框上关闭组件库抽屉
      await input.press('Escape')
      await expectPage.poll(async () => (await readEvents(page)).boardClosed).toBe(1)
    } finally {
      await page.close()
    }
  }, 60_000)

  it('ToolMenu：组字期间不误选工具、清空或关闭菜单，结束后 ArrowDown/Enter/清空回焦正常', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__watchlist_search_ime_test__#toolmenu`)
      const input = page.getByRole('searchbox', { name: '搜索工具' })
      await input.fill('龙虎')
      await expectPage(input).toHaveValue('龙虎')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Enter', 'Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('龙虎')
        await expectPage(input).toBeFocused()
        await expectPage
          .poll(async () => {
            const e = await readEvents(page)
            return { picked: e.toolPicked.length, closed: e.toolMenuClosed }
          })
          .toEqual({ picked: 0, closed: 0 })
      }

      await input.press('ArrowDown')
      await expectPage(input).not.toBeFocused()
      await input.focus()

      await page.getByRole('button', { name: '清空搜索' }).click()
      await expectPage(input).toHaveValue('')
      await expectPage(input).toBeFocused()
      await expectPage.poll(async () => (await readEvents(page)).toolMenuClosed).toBe(0)

      await input.fill('龙虎')
      await input.press('Enter')
      await expectPage.poll(async () => (await readEvents(page)).toolPicked).toEqual(['cn-dragon-tiger'])
    } finally {
      await page.close()
    }
  }, 60_000)

  it('LimitDeskView：组字期间不误清空，结束后 Escape 与清空钮清空并保持焦点', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__watchlist_search_ime_test__#limitdesk`)
      const input = page.getByRole('searchbox', { name: '搜涨停' })
      await input.fill('茅台')
      await expectPage(input).toHaveValue('茅台')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Escape'], mode)
        await expectPage(input).toHaveValue('茅台')
        await expectPage(input).toBeFocused()
      }

      await input.press('Escape')
      await expectPage(input).toHaveValue('')

      await input.fill('五粮')
      await page.getByRole('button', { name: '清空搜索' }).click()
      await expectPage(input).toHaveValue('')
      await expectPage(input).toBeFocused()
    } finally {
      await page.close()
    }
  }, 60_000)
})
