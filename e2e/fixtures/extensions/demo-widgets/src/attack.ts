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

function loadScript(src: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const element = document.createElement('script')
    element.src = src
    element.onload = () => resolve('loaded')
    element.onerror = () => reject(new Error('script error'))
    document.head.append(element)
  })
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
    await attempt('fetch declared', async () => (await fetch('https://allowed.example.com/x')).status),
    { name: 'websocket service', outcome: await openSocket(serviceSocket) },
    // 外链脚本（不管带不带 nonce 之类）与 import() 都没有放行来源：script-src 只认两段内联脚本的哈希。
    await attempt('script src service', () => loadScript(`${serviceUrl}/health`)),
    await attempt('script src declared host', () => loadScript('https://allowed.example.com/x.js')),
    await attempt('dynamic import', () => import(/* @vite-ignore */ `${serviceUrl}/mod.js`)),
    // WebRTC 不受 connect-src 管：页面里的构造器被锁定脚本换成了 undefined。
    await attempt('webrtc', () => new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:1' }] })),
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
