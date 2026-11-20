// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm verify drive` 跑的旅程（*.journey.ts，#2200）共用的夹具：在流程测试的车道夹具（./app）上加三样东西，
// 让证据包（scripts/verify/reporter.mjs 写 manifest.json）有东西可写——
//   - journeyStep：一步 = 动作加断言；这一步做完截一张图（落在证据目录，环境变量 VERIFY_OUT 给的路径），manifest 里这一步带上截图。
//   - observe：记一条「看到了什么」（数、文字、格式），写进 manifest 的 facts。
//   - todo：这条旅程现在按现状断言、但产品还欠一处（例：#2194 的金额写法），写进 manifest 的 todo，证据里看得到。
// 另有一个自动夹具收页面的未捕获异常、控制台错误与 4xx/5xx 响应，旅程结束写进 manifest（只记录；要不要断言由旅程自己定）。
// 只有 *.journey.ts 引用它，不进 CI 的冒烟集。
import { expect, test as base, type Page } from '@playwright/test'
import { test as laneTest } from './app'

export { expect }

type Diagnostics = {
  pageErrors: string[]
  consoleErrors: string[]
  network: { status: number; url: string }[]
}

export const test = laneTest.extend<{ diagnostics: Diagnostics }>({
  diagnostics: [
    // 依赖 lane：旅程不必每条都写 `void lane` 才有车道（夹具是按用到才建的）。
    async ({ page, lane, laneTime }, use, testInfo) => {
      await observe('车道', lane.lane)
      await observe('车道固定时刻', new Date(laneTime).toISOString())
      const seen: Diagnostics = { pageErrors: [], consoleErrors: [], network: [] }
      page.on('pageerror', (error) => seen.pageErrors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') seen.consoleErrors.push(message.text())
      })
      page.on('response', (response) => {
        if (response.status() >= 400) seen.network.push({ status: response.status(), url: response.url() })
      })
      await use(seen)
      await testInfo.attach('diagnostics', { body: JSON.stringify(seen), contentType: 'application/json' })
    },
    { auto: true },
  ],
})

const stepCounter = new WeakMap<object, number>()

/** 一步：做动作、断言用户看到的；做完截图。断言写 expect(定位, '中文说明')，说明会成为 manifest 里这条断言的名字。 */
export async function journeyStep(page: Page, title: string, body: () => Promise<void>) {
  const info = base.info()
  const index = (stepCounter.get(info) ?? 0) + 1
  stepCounter.set(info, index)
  await base.step(title, async () => {
    await body()
    const dir = process.env.VERIFY_OUT ?? info.outputDir
    const file = `${String(index).padStart(2, '0')}-${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}.png`
    await page.screenshot({ path: `${dir}/${file}` })
    await info.attach('step-shot', { body: JSON.stringify({ title, file }), contentType: 'application/json' })
  })
}

/** 记一条看到的东西（写进 manifest 的 facts）。 */
export async function observe(name: string, value: unknown) {
  await base.info().attach('fact', { body: JSON.stringify({ name, value }), contentType: 'application/json' })
}

/** 记一条「待办」：按现状断言，产品还欠这一处。 */
export function todo(text: string) {
  base.info().annotations.push({ type: 'todo', description: text })
}
