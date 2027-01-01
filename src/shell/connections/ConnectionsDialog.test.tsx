// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as expectPage, type Browser } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'

// 连接窗里要真 DOM 才看得出的几件事。没有本机服务，行照偏好画。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { ConnectionsDialog } from '/src/shell/connections/ConnectionsDialog.tsx'
import { createConsoleController } from '/src/workspace/store.ts'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY } from '/src/workspace/model.ts'

const data = new Map([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
const controller = createConsoleController({
  getItem: key => data.get(key) ?? null,
  setItem: (key, value) => data.set(key, value),
})
const kind = location.hash.slice(1)
if (kind === 'rows') {
  controller.receiveConnections([
    { id: 'bit-1', provider: 'bit', name: 'BIT 测试', env: 'live', on: false, manual: false, autoConnect: false, fields: {} },
    { id: 'tdx-local', provider: 'tdx-local', name: '本机通达信', env: 'live', on: true, manual: false, autoConnect: true, fields: {} },
  ])
}
createRoot(document.getElementById('root')).render(h(I18nProvider, { i18n }, h(ConnectionsDialog, {
  controller,
  open: true,
  onOpenChange: next => { document.body.dataset.open = String(next) },
  add: kind === 'rows' ? undefined : kind === 'paper' ? { paperMarket: 'crypto' } : kind === 'market' ? { provider: 'binance', market: true } : { provider: 'okx' },
  agent: controller.store.state.prefs.agent,
  onAgent: () => {},
})))
`

let server: ViteDevServer
let browser: Browser
let origin: string

beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    // 全套并跑时另有测试在同一个根上起开发服务器：共用预构建缓存会互相作废。
    cacheDir: fileURLToPath(new URL('../../../node_modules/.vite-connections-dialog-test', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'connections-dialog-test-fixture',
        resolveId: (id) => (id === '/__connections_dialog_test__.js' ? '\0connections-dialog-test.js' : undefined),
        load: (id) => (id === '\0connections-dialog-test.js' ? fixture : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__connections_dialog_test__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__connections_dialog_test__',
                '<div id="root"></div><script type="module" src="/__connections_dialog_test__.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0]
  // Windows 上单独的 headless_shell 可能在创建进程时返回 EFTYPE。使用同版 Playwright 完整 Chromium 的无头模式。
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
}, 120_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

it('添加窗关掉后去 Agent 页再返回，不再弹出', async () => {
  const page = await browser.newPage()
  try {
    const adding = page.getByRole('dialog', { name: '绑定 OKX 账户' })
    await expectPage(async () => {
      await page.goto(`${origin}__connections_dialog_test__`)
      await adding.waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await adding.getByRole('button', { name: '关闭' }).click()
    await expectPage(adding).toHaveCount(0)
    await page.getByRole('button', { name: '更多', exact: true }).first().click()
    await page.getByRole('menuitem').first().click()
    await page.getByRole('button', { name: '返回连接列表' }).click()
    await page.getByRole('region', { name: '连接列表' }).waitFor()
    await expectPage(adding).toHaveCount(0)
  } finally {
    await page.close()
  }
}, 120_000)

it('开本机模拟账户：只开开户那一个窗，关掉就回到原处', async () => {
  const page = await browser.newPage()
  try {
    const opening = page.getByRole('dialog', { name: '开本机模拟账户' })
    await expectPage(async () => {
      await page.goto(`${origin}__connections_dialog_test__#paper`)
      await opening.waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    // 下面不垫连接窗：页上只有这一个对话框。
    await expectPage(page.locator('[role="dialog"]')).toHaveCount(1)
    await opening.getByRole('button', { name: '关闭' }).click()
    await expectPage(page.locator('body')).toHaveAttribute('data-open', 'false')
  } finally {
    await page.close()
  }
}, 120_000)

it('从选品种来加币安行情：停在加行情的列表上，不要密钥', async () => {
  const page = await browser.newPage()
  try {
    await expectPage(async () => {
      await page.goto(`${origin}__connections_dialog_test__#market`)
      await page.getByRole('dialog', { name: '添加行情数据' }).waitFor({ timeout: 30_000 })
    }).toPass({ timeout: 100_000 })
    await expectPage(page.getByLabel('API Key')).toHaveCount(0)
  } finally {
    await page.close()
  }
}, 120_000)

it('A 股占位行没有改连接的菜单项；停用通达信先确认；BIT 的详情写账户状态', async () => {
  const page = await browser.newPage()
  const open = async (name: string) => page.getByRole('button', { name: `${name} 的更多操作` }).press('Enter')
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await expectPage(async () => {
      await page.goto(`${origin}__connections_dialog_test__#rows`)
      await page
        .getByRole('region', { name: '连接列表' })
        .waitFor({ timeout: 30_000 })
        .catch(() => {
          throw new Error(errors.join(' | ') || '页面没画出连接列表')
        })
    }).toPass({ timeout: 100_000 })
    await open('A 股数据')
    await expectPage(page.getByRole('menuitem', { name: '测试连接' })).toHaveCount(1)
    await expectPage(page.getByRole('menuitemcheckbox', { name: '启动时自动连接' })).toHaveCount(0)

    await page.getByRole('menuitem', { name: '不用本机通达信' }).press('Enter')
    const confirm = page.getByRole('group', { name: '删除 本机通达信' })
    await expectPage(confirm).toContainText('路径一并删')
    await confirm.getByRole('button', { name: '取消' }).press('Enter')
    await open('A 股数据')
    await expectPage(page.getByRole('menuitem', { name: '不用本机通达信' })).toHaveCount(1)
    await page.keyboard.press('Escape')

    await open('BIT 测试')
    await page.getByRole('menuitem', { name: '详情' }).press('Enter')
    await expectPage(page.getByRole('listitem', { name: 'BIT 测试' }).locator('.kc-conn-facts-line')).toContainText(
      '账户',
    )
  } finally {
    await page.close()
  }
}, 120_000)
