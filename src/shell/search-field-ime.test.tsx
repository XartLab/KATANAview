// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser, type Locator, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, describe, it } from 'vite-plus/test'
import { warmUp } from '../ui/browser-test-support'

// 中文输入法（IME）组字回归测试（Refs XartLab/KatanaUI#585）：
// 覆盖 isComposing 与 WebKit/Safari keyCode=229 两种组字信号，验证 Enter / Escape / ArrowDown / ArrowUp / F2
// 在组字期间不误触提交、清空、关窗或跳焦，组字结束后所有原有快捷键与清空回焦行为完整保留。
const fixture = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import { activateLocale, i18n } from '/src/i18n/i18n.ts'
import { TemplateLibraryDialog } from '/src/shell/workspace/TemplateLibraryDialog.tsx'
import { SessionHistory } from '/src/panels/alice-session/SessionHistory.tsx'
import { CatalogItems } from '/src/panels/CatalogItems.tsx'
import { CATALOG } from '/src/panels/catalog.ts'
import { TimeZoneSettingsPage } from '/src/shell/settings/TimeZoneSettingsPage.tsx'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const events = {
  templatePicked: [],
  templateClosed: 0,
  sessionOpened: [],
  sessionBack: 0,
  catalogPicked: [],
  catalogClosed: 0,
}
window.__imeEvents = events

function makeController() {
  const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return createConsoleController({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  })
}

function TemplateCase() {
  const [open, setOpen] = useState(true)
  if (!open) return null
  return h(TemplateLibraryDialog, {
    market: 'cn',
    myTemplates: [],
    favorites: [],
    recents: {},
    onToggleFavorite: () => {},
    onPick: (id) => events.templatePicked.push(id),
    onRemoveMine: () => {},
    onClose: () => {
      setOpen(false)
      events.templateClosed += 1
    },
  })
}

function SessionHistoryCase() {
  const now = Date.now()
  const rows = [
    {
      session: { wsId: 'w1', sessionId: 's1' },
      title: '茅台资金流向复盘',
      updatedAt: now - 60_000,
      running: false,
      preview: '茅台主力净流入',
    },
    {
      session: { wsId: 'w1', sessionId: 's2' },
      title: '茅台季报口径核对',
      updatedAt: now - 120_000,
      running: false,
      preview: '营业收入与合同负债',
    },
  ]
  const directory = {
    list: async (q) => rows.filter((r) => !q || r.title.includes(q) || (r.preview ?? '').includes(q)),
    rename: async () => {},
    remove: async () => {},
  }
  return h(SessionHistory, {
    directory,
    current: rows[0].session,
    onOpen: (session) => events.sessionOpened.push(session.sessionId),
    onBack: () => {
      events.sessionBack += 1
    },
    onRemoved: () => {},
  })
}

function CatalogCase() {
  const [open, setOpen] = useState(true)
  return h(
    DropdownMenu,
    {
      open,
      onOpenChange: (next) => {
        setOpen(next)
        if (!next) events.catalogClosed += 1
      },
    },
    h(DropdownMenuTrigger, { asChild: true }, h('button', { type: 'button' }, '触发')),
    h(
      DropdownMenuContent,
      { role: 'presentation' },
      h(CatalogItems, {
        entries: CATALOG.slice(0, 12),
        label: '添加面板',
        onPick: (kind) => events.catalogPicked.push(kind),
      }),
    ),
  )
}

function TimeZoneCase() {
  const controller = makeController()
  return h(TimeZoneSettingsPage, { controller, show: () => true })
}

const name = location.hash.slice(1) || 'template'
activateLocale('zh-CN').then(() => {
  const map = {
    template: TemplateCase,
    history: SessionHistoryCase,
    catalog: CatalogCase,
    timezone: TimeZoneCase,
  }
  const Comp = map[name] ?? TemplateCase
  createRoot(document.getElementById('root')).render(h(I18nProvider, { i18n }, h(Comp)))
})
`

interface ImeEvents {
  templatePicked: string[]
  templateClosed: number
  sessionOpened: string[]
  sessionBack: number
  catalogPicked: string[]
  catalogClosed: number
}

function readEvents(page: Page): Promise<ImeEvents> {
  return page.evaluate(() => Reflect.get(window, '__imeEvents') as ImeEvents)
}

let server: ViteDevServer
let browser: Browser
let origin: string

/** 在真实输入框上派发 IME 组字期间的 keydown（同时覆盖 isComposing 与 WebKit keyCode=229）。 */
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
  const root = fileURLToPath(new URL('../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: fileURLToPath(new URL('../../node_modules/.vite-search-field-ime-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'search-field-ime-test-fixture',
        resolveId: (id) => (id === '/__search_field_ime_test__.js' ? '\0search-field-ime-test.js' : undefined),
        load: (id) => (id === '\0search-field-ime-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__search_field_ime_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__search_field_ime_test__',
                '<div id="root"></div><script type="module" src="/__search_field_ime_test__.js"></script>',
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
  await warmUp(browser, server, '/__search_field_ime_test__#template')
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

describe('SearchField 迁移后的中文输入法组字与键盘行为', () => {
  it('TemplateLibraryDialog：组字期间不误触打开、清空、关窗或跳焦，结束后恢复正常', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__search_field_ime_test__#template`)
      const input = page.getByRole('searchbox', { name: '搜索模板' })
      await input.fill('龙虎')
      await expectPage(input).toHaveValue('龙虎')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Enter', 'Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('龙虎')
        await expectPage(input).toBeFocused()
        await expectPage
          .poll(async () => {
            const e = await readEvents(page)
            return { picked: e.templatePicked.length, closed: e.templateClosed }
          })
          .toEqual({ picked: 0, closed: 0 })
      }

      // 组字结束后：ArrowDown 进结果卡，/ 回到搜索框，Enter 打开首项，Escape 先清空不关窗
      await input.press('ArrowDown')
      await expectPage(input).not.toBeFocused()
      await page.keyboard.press('/')
      await expectPage(input).toBeFocused()

      await input.press('Enter')
      await expectPage.poll(async () => (await readEvents(page)).templatePicked.length).toBe(1)

      await input.press('Escape')
      await expectPage(input).toHaveValue('')
      await expectPage.poll(async () => (await readEvents(page)).templateClosed).toBe(0)

      // 清空钮点完焦点留在输入框
      await input.fill('复盘')
      await page.getByRole('button', { name: '清空搜索' }).click()
      await expectPage(input).toHaveValue('')
      await expectPage(input).toBeFocused()
    } finally {
      await page.close()
    }
  }, 60_000)

  it('SessionHistory：组字期间不误触打开、切换高亮、改名或返回，结束后全套快捷键正常', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__search_field_ime_test__#history`)
      const input = page.getByRole('combobox', { name: '搜会话的标题和内容' })
      await expectPage(page.getByRole('option')).toHaveCount(2)
      await input.fill('茅台')
      const beforeActive = await input.getAttribute('aria-activedescendant')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['ArrowDown', 'ArrowUp', 'Enter', 'F2', 'Escape'], mode)
        await expectPage(input).toHaveValue('茅台')
        await expectPage(input).toHaveAttribute('aria-activedescendant', beforeActive ?? '')
        await expectPage(page.getByRole('textbox', { name: '会话标题' })).toHaveCount(0)
        await expectPage
          .poll(async () => {
            const e = await readEvents(page)
            return { opened: e.sessionOpened.length, back: e.sessionBack }
          })
          .toEqual({ opened: 0, back: 0 })
      }

      // 组字结束后：ArrowDown 切到第二条、Enter 打开、第一次 Escape 清空、第二次 Escape 返回
      await input.press('ArrowDown')
      await expectPage(input).not.toHaveAttribute('aria-activedescendant', beforeActive ?? '')
      await input.press('Enter')
      await expectPage.poll(async () => (await readEvents(page)).sessionOpened).toEqual(['s2'])

      await input.press('Escape')
      await expectPage(input).toHaveValue('')
      await expectPage.poll(async () => (await readEvents(page)).sessionBack).toBe(0)

      await input.press('Escape')
      await expectPage.poll(async () => (await readEvents(page)).sessionBack).toBe(1)
    } finally {
      await page.close()
    }
  }, 60_000)

  it('CatalogItems：组字期间不误触选中面板、清空或关闭菜单，结束后 ArrowDown/Enter/清空正常', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__search_field_ime_test__#catalog`)
      const input = page.getByRole('searchbox', { name: '搜索面板' })
      await input.fill('图表')
      await expectPage(input).toHaveValue('图表')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Enter', 'Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('图表')
        await expectPage(input).toBeFocused()
        await expectPage
          .poll(async () => {
            const e = await readEvents(page)
            return { picked: e.catalogPicked.length, closed: e.catalogClosed }
          })
          .toEqual({ picked: 0, closed: 0 })
      }

      await input.press('ArrowDown')
      await expectPage(input).not.toBeFocused()
      await input.focus()
      // Radix DropdownMenu 在 document capture 阶段先截获非组字 Escape 关菜单；清空按钮不关菜单且焦点回输入框
      await page.getByRole('button', { name: '清空搜索' }).click()
      await expectPage(input).toHaveValue('')
      await expectPage(input).toBeFocused()
      await expectPage.poll(async () => (await readEvents(page)).catalogClosed).toBe(0)

      await input.fill('图表')
      await input.press('Enter')
      await expectPage.poll(async () => (await readEvents(page)).catalogPicked.length).toBe(1)
    } finally {
      await page.close()
    }
  }, 60_000)

  it('TimeZoneSettingsPage：组字期间不误清空或跳焦，结束后 ArrowDown 经 aria-controls 进列表', async () => {
    const page = await browser.newPage()
    try {
      await page.goto(`${origin}__search_field_ime_test__#timezone`)
      const input = page.getByRole('searchbox', { name: '搜索时区' })
      await input.fill('上海')
      await expectPage(input).toHaveValue('上海')

      for (const mode of ['isComposing', 'keyCode229'] as const) {
        await sendImeKeys(input, ['Escape', 'ArrowDown'], mode)
        await expectPage(input).toHaveValue('上海')
        await expectPage(input).toBeFocused()
      }

      await input.press('ArrowDown')
      await expectPage(page.getByRole('option').first()).toBeFocused()
      await input.focus()
      await input.press('Escape')
      await expectPage(input).toHaveValue('')
    } finally {
      await page.close()
    }
  }, 60_000)
})
