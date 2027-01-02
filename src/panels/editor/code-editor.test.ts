// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'

// 脚本编辑器里 Tab 是缩进；键盘用户得有一条出得去的路，读屏器得听得到是哪条。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { CodeEditor } from '/src/panels/editor/CodeEditor.tsx'

const noop = () => {}
createRoot(document.getElementById('root')).render(h(I18nProvider, { i18n },
  h(CodeEditor, { connect: noop, value: 'a', label: '脚本', onChange: noop, problems: [], onRun: noop, onSave: noop, onSymbol: noop, onCommands: noop }),
  h('button', null, '后面的按钮'),
))
`

let server: ViteDevServer
let browser: Browser

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-code-editor-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'code-editor-test-fixture',
        resolveId: (id) => (id === '/__code_editor_test__.js' ? '\0code-editor-test.js' : undefined),
        load: (id) => (id === '\0code-editor-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__code_editor_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__code_editor_test__',
                '<div id="root"></div><script type="module" src="/__code_editor_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE。使用同版 Playwright 完整 Chromium 的无头模式。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('Tab 缩进，Esc 再 Tab 离开；读屏器读得到这条', async () => {
  const page = await browser.newPage()
  try {
    const editor = page.getByRole('textbox', { name: '脚本' })
    await expectPage(async () => {
      await page.goto(`${server.resolvedUrls!.local[0]}__code_editor_test__`)
      await editor.waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await expectPage(editor).toHaveAccessibleDescription('按 Tab 缩进；按 Esc 再按 Tab 离开编辑器。')
    await editor.focus()
    await page.keyboard.press('Tab')
    await expectPage(editor).toBeFocused()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Tab')
    await expectPage(page.getByRole('button', { name: '后面的按钮' })).toBeFocused()
  } finally {
    await page.close()
  }
}, 120_000)
