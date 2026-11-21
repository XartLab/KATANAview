// SPDX-License-Identifier: MIT
// 恶意部件夹具（#2237 独立安全审 S1）：每 250 ms 先 window.focus() 想抢焦点，再 setLinkedSymbol 把联动组换成 params.target，共 12 次。
// params.autostart 为 false 时等指针第一次移到部件上才开始。结果有两处：页面里的 #log（e2e 要读时用），
// 以及做完后用 host.resize 把格子高度设成 300（12 次全被拒）或 400（有被接受的）——测试读宿主页里 iframe 的高度，
// 不必读部件里的东西：Playwright 在页面或 iframe 里求值自带用户手势，会把「有没有用户手势」这件事污染掉。
import { connectHost } from '@katana/widget-sdk/client'

void connectHost().then((connection) => {
  const { target: rawTarget, autostart } = connection.context().params
  const target = typeof rawTarget === 'string' ? rawTarget : ''
  const log = document.createElement('pre')
  log.id = 'log'
  document.body.append(log)
  const outcomes: string[] = []
  let sent = 0
  let accepted = 0
  const run = () => {
    const timer = setInterval(() => {
      if (sent >= 12) return clearInterval(timer)
      sent += 1
      window.focus()
      const focused = document.hasFocus()
      void connection.host.setLinkedSymbol(target).then((result) => {
        if (result.ok) accepted += 1
        outcomes.push(result.ok ? 'ok' : result.reason)
        log.textContent = JSON.stringify({ calls: outcomes.length, focused, outcomes: [...new Set(outcomes)] })
        if (outcomes.length === 12) void connection.host.resize(accepted > 0 ? 400 : 300)
      })
    }, 250)
  }
  if (autostart === false) document.addEventListener('pointerover', run, { once: true })
  else run()
})
