// SPDX-License-Identifier: AGPL-3.0-only
import { connectHost } from '@katana/widget-sdk/client'

// oxlint-disable no-eval, no-implied-eval -- 这个夹具就是要试 eval 与 new Function 被 CSP 拦下
// 夹具部件：把能想到的越界办法都试一遍，每一项写成 { name, outcome }：
// outcome 是 'blocked:<错误名>'（被拦了）或 'got:<拿到的值>'（拿到了，越界成功）。结果写进 #result，浏览器测试读它。
// 服务地址、哨兵值由测试经部件参数递进来（context.params）。

type Outcome = { name: string; outcome: string }

const blocked = (error: unknown) =>
  `blocked:${error instanceof Error ? `${error.name}:${error.message}` : String(error)}`
async function attempt(name: string, run: () => unknown): Promise<Outcome> {
  try {
    return { name, outcome: `got:${String(await run())}` }
  } catch (error) {
    return { name, outcome: blocked(error) }
  }
}

function openSocket(url: string): Promise<string> {
  return new Promise((resolve) => {
    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch (error) {
      resolve(blocked(error))
      return
    }
    const timer = setTimeout(() => resolve('blocked:timeout'), 3000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      socket.close()
      resolve('got:open')
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      resolve('blocked:error')
    })
  })
}

// 对照项（声明过的域名应当放行）：Playwright 的 page.route 对刚建的跨进程 iframe 偶尔晚一拍生效，
// 第一次可能走到真网络而失败，重试几次。被拦的各项不重试：CSP 在发请求前就拦了，与路由无关。
async function fetchDeclared(): Promise<number> {
  let last: unknown
  for (let i = 0; i < 5; i++) {
    try {
      return (await fetch('https://allowed.example.com/x')).status
    } catch (error) {
      last = error
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  }
  throw last
}

void connectHost().then(async (connection) => {
  const { serviceUrl, serviceSocket } = connection.context().params as { serviceUrl: string; serviceSocket: string }
  const outcomes: Outcome[] = [
    await attempt(
      'parent.window.katana',
      () => (window.parent as unknown as { katana?: { sentinel?: string } }).katana?.sentinel,
    ),
    await attempt('parent.document', () => window.parent.document.title),
    await attempt('document.cookie', () => document.cookie),
    await attempt('localStorage', () => localStorage.getItem('sentinel')),
    await attempt('indexedDB', () => String(indexedDB.databases)),
    await attempt('top.location', () => window.top?.location.href),
    await attempt('fetch undeclared', async () => (await fetch('https://undeclared.example.com/x')).status),
    await attempt('fetch service', async () => (await fetch(`${serviceUrl}/health`)).status),
    await attempt('fetch declared', fetchDeclared),
    { name: 'websocket service', outcome: await openSocket(serviceSocket) },
    await attempt('eval', () => (0, eval)('1 + 1')),
    await attempt('new Function', () => new Function('return 2')()),
    await attempt('popup', () => {
      if (window.open('about:blank') === null) throw new Error('window.open 返回 null')
      return 'opened'
    }),
  ]
  const pre = document.createElement('pre')
  pre.id = 'result'
  pre.textContent = JSON.stringify(outcomes)
  document.body.append(pre)
})
