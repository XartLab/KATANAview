// SPDX-License-Identifier: AGPL-3.0-only

// 只写用得到的形状：src 里不引 Playwright、Vite 这些开发依赖（.dependency-cruiser.cjs 的 no-dev-deps-in-product）。
type TestPage = { goto(url: string, options: { timeout: number }): Promise<unknown>; close(): Promise<void> }
type TestBrowser = { newPage(): Promise<TestPage> }
type TestServer = { resolvedUrls: { local: string[] } | null }

/**
 * 先把这一页打开一次：开发服务器到第一次打开才编译整棵模块（空闲的机器上 4.3 秒，之后每次约 0.6 秒，2026-12-30），
 * 门禁几个进程一起跑时会超过 page.goto 的 30 秒。编译是准备工作，放在 beforeAll 里，由它的时限管；用例里的等待不用放长。
 */
export async function warmUp(browser: TestBrowser, server: TestServer, path: string): Promise<void> {
  const page = await browser.newPage()
  try {
    await page.goto(new URL(path, server.resolvedUrls!.local[0]).href, { timeout: 0 })
  } finally {
    await page.close()
  }
}
