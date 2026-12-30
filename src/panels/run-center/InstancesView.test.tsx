// SPDX-License-Identifier: AGPL-3.0-only
import { chromium, expect as check, type Browser } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it } from 'vite-plus/test'
import { warmUp } from '../../ui/browser-test-support'

// 只接本页的快照和指令收件箱。允许先换掉 store，再决定何时通知 React。
const fixture = `
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from '@lingui/react'
import { i18n } from '/src/i18n/i18n.ts'
import { InstancesView } from '/src/panels/run-center/InstancesView.tsx'
const root = createRoot(document.getElementById('root'))
const instrumentId = 'BTC-USDT-SWAP.OKX'
const item = { id:'btc', catalogId:'trend', catalogVersion:'1', account:'A', symbols:[instrumentId], params:{},
 state:location.hash.slice(1) || 'running', fillsToday:null, pnlToday:null, closeUnfinished:true,
 ownPositions:[{instrumentId,side:'LONG',quantity:'0.02'}] }
const snapshot = {engine:{node:'n',exec:'gateway',venue:'OKX',state:'running',halted:null,ts:Date.now()},
 account:{accountId:'A',balances:[]},strategies:[],catalog:[],instances:[item],instruments:[],orders:[],fills:[],positions:[],interventions:null}
const view = {link:'connected',snapshot,records:{btc:{birth:'one'}},receivedAt:Date.now()}
let state
const listeners = new Set()
window.sent = []
const store = {get:()=>state,subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn)},
 instance:async (...args)=>{window.sent.push(args);return window.reply ?? {ok:true}}}
window.frame = (change, notify=true) => {
 const instances = change==='gone'?[]:[{...item,account:change==='account'?'B':'A',
  ...(change==='flip'?{ownPositions:[{instrumentId,side:'SHORT',quantity:'0.5'}]}:{})}]
 const records = {btc:{birth:change==='birth'?'two':'one'}}
 const interventions = [{action:'instance.create',instance:'btc',outcome:'succeeded',recordedAt:change==='create'?2:1}]
 state = {view:{...view,snapshot:{...snapshot,instances,interventions},records},stop:{status:'idle'}}
 if(!notify)return
 root.render(h(I18nProvider,{i18n},h(InstancesView,{snapshot:state.view.snapshot,records,store,locked:false,
 rejects:[],now:Date.now(),selected:null,onSelect:()=>{},linkId:null})))
 listeners.forEach(fn=>fn())
}
window.frame()
`
let server: ViteDevServer
let browser: Browser
beforeAll(async () => {
  server = await createServer({
    cacheDir: 'node_modules/.vite-instance-command-test',
    server: { host: '127.0.0.1', port: 0 },
    plugins: [
      {
        name: 'instance-command-test',
        configureServer(vite) {
          vite.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__instances__') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await vite.transformIndexHtml(req.url, `<div id="root"></div><script type="module">${fixture}</script>`),
            )
          })
        },
      },
    ],
  })
  await server.listen()
  browser = await chromium.launch(process.platform === 'win32' ? { executablePath: chromium.executablePath() } : {})
  await warmUp(browser, server, '/__instances__')
}, 120_000)
afterAll(async () => {
  await browser?.close()
  await server?.close()
})

async function open(name: string) {
  const page = await browser.newPage()
  page.on('pageerror', (error) => console.error(error.message))
  const state = name === '恢复' ? 'paused' : name === '删除' ? 'stopped' : 'running'
  await page.goto(`${server.resolvedUrls!.local[0]}__instances__#${state}`)
  await page.getByRole('button', { name: `${name} btc`, exact: true }).click({ timeout: 15000 })
  return page
}

it('暂停没有回执时提醒重连后核对状态', async () => {
  const page = await open('暂停')
  try {
    await page.evaluate(`window.reply = {ok:false,unanswered:true,message:'timeout'}`)
    await page.getByRole('button', { name: '暂停', exact: true }).click()
    await check(page.getByText('暂停 btc 没有回执，请在重连后核对实例状态。')).toBeVisible()
  } finally {
    await page.close()
  }
}, 120_000)

it('停止转平仓保留原因，确认后随指令送达', async () => {
  const page = await open('停止')
  try {
    const reason = page.getByLabel('原因', { exact: true })
    await reason.fill('核对仓位')
    await page.getByRole('button', { name: '平仓并停止…', exact: true }).click()
    await check(reason).toHaveValue('核对仓位')
    await page.getByRole('button', { name: '平仓并停止', exact: true }).click()
    expect(await page.evaluate('window.sent')).toEqual([['close_stop', 'btc', '核对仓位']])
  } finally {
    await page.close()
  }
}, 120_000)

it.each(['停止', '暂停', '恢复', '删除', '只停开仓', '平仓并停止'])(
  '%s 发送前重新核对账户',
  async (name) => {
    const page = await open(name)
    try {
      await page.evaluate(`window.frame('account',false)`)
      if (name === '停止') await page.getByLabel('原因', { exact: true }).press('Enter')
      else await page.getByRole('button', { name, exact: true }).click()
      expect(await page.evaluate('window.sent')).toEqual([])
      await check(page.getByRole('alert')).toContainText('重新打开')
    } finally {
      await page.close()
    }
  },
  120_000,
)

it('平仓确认后仓位变了、界面还没画出来：不发，看到新仓位再确认', async () => {
  const page = await open('平仓并停止')
  try {
    await page.evaluate(`window.frame('flip',false)`)
    await page.getByRole('button', { name: '平仓并停止', exact: true }).click()
    expect(await page.evaluate('window.sent')).toEqual([])
    await check(page.getByRole('alert')).toContainText('仓位刚变了')
    await page.evaluate(`window.frame('flip')`)
    await page.getByRole('button', { name: '平仓并停止', exact: true }).click()
    expect(await page.evaluate('window.sent')).toEqual([['close_stop', 'btc', '']])
  } finally {
    await page.close()
  }
}, 120_000)

it.each(['account', 'gone', 'birth', 'create'])(
  '快照变化 %s 后旧确认持续作废',
  async (change) => {
    const page = await open('平仓并停止')
    try {
      await page.evaluate(`window.frame('${change}')`)
      await check(page.getByRole('alert')).toContainText('重新打开')
      await page.evaluate('window.frame()')
      await check(page.getByRole('button', { name: '平仓并停止', exact: true })).toBeDisabled()
      await check(page.getByText(/现在要平/)).toHaveCount(0)
      await page.getByRole('button', { name: '取消', exact: true }).click()
      await page.getByRole('button', { name: '停止 btc', exact: true }).click()
      await check(page.getByLabel('原因', { exact: true })).toHaveValue('')
      await page.getByRole('button', { name: '停止', exact: true }).click()
      expect(await page.evaluate('window.sent')).toEqual([['stop', 'btc', '']])
    } finally {
      await page.close()
    }
  },
  120_000,
)
