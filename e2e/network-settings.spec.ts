// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from './journeys/app'
import { openApp } from './enter-app'

// 设置 › 网络（#1609）在真页面里：三选一、自定义的字段、测试按钮、保存、用户名和密码只写不读。服务是测试车道所在的真服务进程，
// 「测试」连的地址由 playwright.config.ts 换成 http://okx.test/…（KATANA_NETWORK_PROBE_URL），测试起一个本机的「代理」应答它：
// 请求真的经过这个代理才会收到（okx.test 解析不了），所以收到了就证明是设置里的代理在转。

const TIME = '{"code":"0","msg":"","data":[{"ts":"1"}]}'
const USER = 'proxy-user'
const PASSWORD = 'pw-secret-123'

async function fakeProxy() {
  const requests: { line: string; authorization?: string }[] = []
  const server: Server = createServer((request, response) => {
    requests.push({
      line: `${request.method} ${request.url}`,
      authorization: request.headers['proxy-authorization'],
    })
    response.writeHead(200, { 'content-type': 'application/json' }).end(TIME)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, requests, close: () => server.close() }
}

/** 一个现在没人听的端口。 */
async function deadPort() {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

test.use({ viewport: { width: 1280, height: 900 } })

test('设置 › 网络：自定义代理填好、测试通、保存；用户名和密码只写不读，换页面重开设置还在', async ({ page, lane }) => {
  void lane
  const proxy = await fakeProxy()
  const dead = await deadPort()
  const panel = () => page.getByRole('dialog')
  const openNetwork = async () => {
    await page.getByRole('button', { name: /^打开菜单/ }).click()
    // #1837 把主菜单的「设置 ›」并成「设置…」，各页在设置对话框的「设置页」列表里。
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await panel().getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '网络' }).click()
    await expect(panel().getByRole('heading', { name: '网络' })).toBeVisible()
  }
  const mode = (name: string) => panel().getByRole('button', { name, exact: true })
  const now = () => panel().getByText(/^(直连|自定义代理|系统代理|环境变量里的代理)/)
  const testStatus = () => panel().locator('small[role="status"]').last()
  try {
    await openApp(page)
    await openNetwork()
    // 服务进程在各缩放档之间共用，前一档存下的用户名密码还在：先走一遍「两项都清空再保存」删掉，
    // 同时核对删除这条路真的走通（下面「不带凭据」的断言要靠它）。
    await mode('自定义').click()
    await panel().getByRole('textbox', { name: '代理主机' }).fill('127.0.0.1')
    await panel().getByRole('textbox', { name: '代理端口' }).fill(String(dead))
    await panel().getByRole('textbox', { name: '代理用户名' }).fill('x')
    await panel().getByRole('textbox', { name: '代理用户名' }).fill('')
    await panel().getByRole('button', { name: '保存', exact: true }).click()
    await expect(now()).toHaveText(`自定义代理 HTTP 127.0.0.1:${dead}`)
    await expect(panel().getByText('代理不要求验证就留空')).toBeVisible()
    await mode('跟随系统').click()
    await expect(now()).not.toContainText('自定义代理')
    await expect(mode('跟随系统')).toHaveAttribute('aria-pressed', 'true')

    // 选「不用代理」立刻生效：现在写直连。
    await mode('不用代理').click()
    await expect(now()).toHaveText('直连')
    await expect(mode('不用代理')).toHaveAttribute('aria-pressed', 'true')

    // 选「自定义」：出现类型、主机、端口、用户名、密码；没填全不能测试和保存。
    await mode('自定义').click()
    const host = panel().getByRole('textbox', { name: '代理主机' })
    const port = panel().getByRole('textbox', { name: '代理端口' })
    await expect(host).toBeVisible()
    // 服务里留着上一次存的主机端口（换回别的档不清）：先清空，再看没填全不能测试和保存。
    await host.fill('')
    await port.fill('')
    await expect(panel().getByRole('button', { name: '测试', exact: true })).toBeDisabled()
    await expect(panel().getByRole('button', { name: '保存', exact: true })).toBeDisabled()
    await expect(panel().getByLabel('代理密码')).toHaveAttribute('type', 'password')

    // 端口没人听：测试回「连不上」，不装通。
    await host.fill('127.0.0.1')
    await port.fill(String(dead))
    await panel().getByRole('button', { name: '测试', exact: true }).click()
    await expect(testStatus()).toContainText('连不上')

    // 端口对了：测试通，显示延迟；请求确实经过了这个代理（okx.test 只有它能应答）。
    await port.fill(String(proxy.port))
    await panel().getByRole('button', { name: '测试', exact: true }).click()
    await expect(testStatus()).toHaveText(/^通了，延迟 \d+ 毫秒$/)
    expect(proxy.requests.map((item) => item.line)).toEqual(['GET http://okx.test/api/v5/public/time'])
    expect(proxy.requests[0]!.authorization).toBeUndefined()

    // 还没保存：现在还是直连。
    await expect(now()).toHaveText('直连')

    // 填上用户名和密码，保存：现在写自定义代理，输入框清空，写「已保存」，页面上任何地方都没有密码。
    await panel().getByRole('textbox', { name: '代理用户名' }).fill(USER)
    await panel().getByLabel('代理密码').fill(PASSWORD)
    await panel().getByRole('button', { name: '保存', exact: true }).click()
    await expect(now()).toHaveText(`自定义代理 HTTP 127.0.0.1:${proxy.port}`)
    await expect(panel().getByRole('textbox', { name: '代理用户名' })).toHaveValue('')
    await expect(panel().getByLabel('代理密码')).toHaveValue('')
    await expect(panel().getByText('已保存，不显示')).toBeVisible()
    expect(await page.locator('body').innerText()).not.toContain(PASSWORD)
    await expect(panel().getByRole('button', { name: '保存', exact: true })).toBeDisabled()

    // 不再填凭据直接测试：用的是服务里存的那一份（代理收到了 Proxy-Authorization）。
    await panel().getByRole('button', { name: '测试', exact: true }).click()
    await expect(testStatus()).toHaveText(/^通了，延迟 \d+ 毫秒$/)
    expect(proxy.requests.at(-1)!.authorization).toBe(`Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`)

    // 刷新页面再开设置：自定义还选着，主机端口还在（存在服务那边，不在页面里）。
    await page.reload()
    await expect(page.getByRole('button', { name: /^打开菜单/ })).toBeVisible()
    await openNetwork()
    await expect(mode('自定义')).toHaveAttribute('aria-pressed', 'true')
    await expect(panel().getByRole('textbox', { name: '代理主机' })).toHaveValue('127.0.0.1')
    await expect(panel().getByRole('textbox', { name: '代理端口' })).toHaveValue(String(proxy.port))
    await expect(now()).toHaveText(`自定义代理 HTTP 127.0.0.1:${proxy.port}`)
  } finally {
    // 共用的服务进程里这个设置是全局的：还原成跟随系统，别影响别的用例。
    if (
      await mode('跟随系统')
        .isVisible()
        .catch(() => false)
    ) {
      await mode('跟随系统').click()
      // 等服务那边真改完再收场：点了就关页面，请求可能还没发出去，下一个缩放档的用例会读到这一档的自定义。
      await expect(now()).not.toContainText('自定义代理')
    }
    proxy.close()
  }
})
