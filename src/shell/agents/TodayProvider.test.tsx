// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect, type Browser, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 和 TrialBar 一样用真实 DOM。只替换外部读数，保留工作区的 React 生命周期、分页和表格菜单。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { createStore } from '@tanstack/react-store'
import { I18nProvider } from '@lingui/react'
import { i18n, activateLocale } from '/src/i18n/i18n.ts'
import { PanelHostContext } from '/src/panels/kit/host.ts'
import { TodayScope } from '/src/shell/agents/TodayScope.tsx'
import { TodayBody } from '/src/panels/today/TodayBody.tsx'
import { TodayNews } from '/src/panels/news/TodayNews.tsx'
import { PositionsBody } from '/src/panels/positions/PositionsBody.tsx'
await activateLocale('zh-CN')
const instrument = 'BTCUSDT-PERP.BINANCE'
const currency = 'USD'
const now = Date.UTC(2026,11,29,12)
const accounts = ['paper','replay'].map(source => ({id:source, name:source, source, currency, archivedAt:null, positionMode:'netting', costMethod:'fifo'}))
const trades = accounts.map(({id},i)=>({id,accountId:id,instrument,kind:'fill',time:now-3600000,price:String(120+i),qty:'1',fees:[{amount:String(i+1),currency}]}))
trades[0].fees.push({amount:'8',currency:'BNB'})
const cashflows = trades.map((f,i)=>({...f,kind:'funding',amount:String(5+i),currency}))
const spec = {ref:instrument,kind:'linear',quote:currency,base:'BTC',contractSize:'1',tickSize:'0.01',qtyStep:'1'}
const rows = trades.map(f=>({accountId:f.id,accountSource:f.id,estimated:false,closeId:f.id,closeTime:f.time,openId:null,instrument,pnl:'10',pnlCurrency:currency,fees:[],flags:[]}))
const ledger = { store:createStore({version:1,status:'ready'}),queryAll:({kind})=>({accounts,trades,cashflows,instruments:[spec]})[kind]??[],journalRows:()=>rows }
ledger.query=ledger.queryAll
window.book = {accounts,positions:accounts.map(({id},i)=>({accountId:id,instrument,leg:'net',qty:'1',avgPrice:i?'100':'300',lots:[{id,qty:'1',direction:'long',price:i?'100':'300',time:1}],realizedPnl:[],fees:[]})),margins:new Map(),specs:new Map([[instrument,spec]]),classOf:()=>null,liveOrders:[],prices:new Map([[instrument,'200']])}
const settings = {todayView:true,view:'symbolAccount',todayFocus:location.search?'instrument|'+instrument:''}
const instance = {id:'j',kind:'journal',group:'A',config:{settings,columns:[]}}
const ctx = {settings,instance,workspaceId:'w',spec:{columns:[]},dispatch:()=>{}}
const store = createStore({prefs:{connections:[],targets:[]},workspace:{workspaces:[{id:'w',layout:{panes:[{widgets:[instance]}]}}]}})
const controller = {store,ledger,execution:{store:createStore({version:1,pending:[]}),replayAccount:()=>null,tradable:()=>true},proposals:{store:createStore({version:1})},pendingItems:()=>[]}
window.provider = {source:'test',spec:{refresh:{kind:'manual'}},query:async (_,params)=>{
 const story = {title:'日初消息',time:now-36000000,symbols:instrument,key:'first',source:'新闻'}
 if(params.cursor) {const {promise,resolve}=Promise.withResolvers();window.finish=resolve;await promise}
 return {source:{},rows:params.cursor?[story]:Array.from({length:200},(_,i)=>({...story,time:now-i,key:String(i),symbols:'OTHER',title:'其他',nextCursor:i===199?'older':null}))}
}}
const root = createRoot(document.getElementById('root'))
window.connect = (connected, today = true) => {
 window.connected = connected
 root.render(h(I18nProvider,{i18n},h(PanelHostContext,{value:controller},h(TodayScope,{today:today?{workspaceId:'w',controller,connections:[],openPending:()=>{}}:null},
 h('input'),h('output',null,String(connected)),h(TodayBody,{ctx}),h(TodayNews,{ctx}),h('div',{style:{height:400}},h(PositionsBody,{ctx})))))
 )
}
window.connect(true)
`
const inputs: Record<string, string> = {
  'use-book-input': 'export const usePositionBookInput=()=>window.book',
  'use-risk-views': 'export const useRiskViews=()=>({views:new Map(),now:Date.UTC(2026,11,29,12)})',
  LocalServiceStatus: "export const useServiceConnection=()=>({status:window.connected?'connected':'disconnected'})",
  'use-news-provider': 'export const useNewsProvider=()=>window.provider',
  'use-refresh-settings': 'export const usePanelRefresh=()=>false',
  'use-alert-mirror': 'export const useAlertBook=()=>({alerts:[]})',
  inbox: 'export const inboxClient={list:async()=>null}',
  monitor: 'export const monitorClient={viewOrAbsent:async()=>null}',
}
let server: ViteDevServer
let browser: Browser
let origin: string
beforeAll(async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  server = await createServer({
    root,
    cacheDir: 'node_modules/.vite-today-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'today-test',
        enforce: 'pre',
        resolveId(id, importer) {
          if (id === '/__today.js') return '\0today.js'
          const name = id.split('/').at(-1)!
          if (
            Object.hasOwn(inputs, name) &&
            /\/(use-today|TodayProvider|use-news-feed|use-handover|PositionsBody)\.tsx?$/.test(importer ?? '')
          )
            return '\0today-' + name + '.js'
        },
        load(id) {
          if (id === '\0today.js') return fixture
          if (id.startsWith('\0today-')) return inputs[id.slice(7, -3)]
        },
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (!req.url?.startsWith('/__today_test')) return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(
                '/__today_test',
                '<div id="root"></div><script type="module" src="/__today.js"></script>',
              ),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  origin = server.resolvedUrls!.local[0] + '__today_test'
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__today_test')
}, 120000)
afterAll(async () => {
  await browser?.close()
  await server?.close()
})
async function check(run: (page: Page) => Promise<void>, query = '') {
  const page = await browser.newPage()
  try {
    page.on('pageerror', (error) => console.error(error.message, error.stack))
    await page.goto(origin + query)
    await page.locator('output').waitFor({ timeout: 30000 })
    await run(page)
  } finally {
    await page.close()
  }
}
it(
  '未平、手续费和资金费跟随来源组',
  () =>
    check(async (page) => {
      const summary = page.locator('.kc-today-summary')
      for (const [index, pnl, fee, funding] of [
        [0, '-100.00', '1.00', '+5.00'],
        [1, '+100.00', '2.00', '+6.00'],
      ] as const) {
        const group = summary.locator('button[aria-pressed]').nth(index)
        if (index) await group.click()
        await expect(group).toHaveAttribute('aria-pressed', 'true')
        for (const [label, value] of [
          ['未平', pnl],
          ['手续费', fee],
          ['资金费', funding],
        ] as const)
          await expect(summary.getByRole('button', { name: new RegExp('^' + label + ' ') })).toContainText(
            (index ? '回放' : '模拟盘') + ' · ' + value + ' USD',
          )
      }
      await summary.getByRole('button', { name: /模拟盘.*BNB/ }).click()
      await expect(summary.getByRole('button', { name: /^手续费/ })).toContainText('8.00 BNB')
      await expect(summary.locator('svg circle')).toHaveCount(0)
    }),
  60000,
)
it(
  '今天持仓的行尾和右键保留查看和保护，不能平仓或反手',
  () =>
    check(async (page) => {
      // 行尾留保护，没有单仓和分组的平仓按钮
      const actions = page.locator('.kc-pb-actions')
      await expect(actions.getByRole('button', { name: /^保护仓位/ }).first()).toBeAttached()
      await expect(actions.getByRole('button', { name: /平仓|平掉/ })).toHaveCount(0)
      await page.locator('.kc-pb-row.is-leaf').first().click({ button: 'right' })
      await expect(page.getByText('保护仓位…', { exact: true })).toBeVisible()
      await expect(page.getByText('在图上打开', { exact: true })).toBeVisible()
      await expect(page.getByText(/^(平仓|反手)$/)).toHaveCount(0)
    }),
  60000,
)
it(
  '曲线只显示本组的成交标记和开平详情',
  () =>
    check(async (page) => {
      const chart = page.locator('.kc-today-summary svg[role=img]')
      for (const [index, price] of ['120', '121'].entries()) {
        if (index) await page.locator('.kc-today-summary button[aria-pressed]').nth(index).click()
        await expect(chart.locator('circle')).toHaveCount(1)
        await chart.locator('circle').hover()
        await expect(page.getByRole('button', { name: /BTCUSDT.*平仓/ })).toContainText(price + ' × 1')
        await expect(page.getByRole('button', { name: /BTCUSDT.*开仓/ })).toHaveCount(0)
      }
    }),
  60000,
)
it(
  '服务断线和重连保留未保存的工作区输入',
  () =>
    check(async (page) => {
      const input = page.locator('#root input').first()
      await input.fill('未保存的剧本')
      for (const connected of [false, true]) {
        await page.evaluate(`window.connect(${connected})`)
        await expect(page.locator('output')).toHaveText(String(connected))
        await expect(input).toHaveValue('未保存的剧本')
      }
    }),
  60000,
)
it(
  '加上、去掉「今天」面板不重建画布，没保存的输入还在',
  () =>
    check(async (page) => {
      const input = page.locator('#root input').first()
      await expect(page.locator('.kc-pb-row').first()).toBeVisible()
      await input.fill('未保存的限额')
      await page.evaluate('window.connect(true, false)')
      await expect(page.getByText('正在读取台账').first()).toBeVisible()
      await expect(input).toHaveValue('未保存的限额')
      await page.evaluate('window.connect(true, true)')
      await expect(page.locator('.kc-pb-row').first()).toBeVisible()
      await expect(input).toHaveValue('未保存的限额')
    }),
  60000,
)
it(
  '消息翻页时不误报空，第二页命中后补上标记',
  () =>
    check(async (page) => {
      await expect(page.getByText('正在读取消息')).toBeVisible()
      await page.waitForFunction('!!window.finish')
      await page.evaluate('window.finish()')
      await expect(page.getByText(/日初消息/).first()).toBeVisible()
      await expect(page.locator('.kc-today-summary svg rect')).toHaveCount(1)
    }, '?filter'),
  60000,
)
