// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel, setTime } from './support'

// 「数据 › 盘后」（#2998）：A 股盘后管道在测试车道上跑一遍（车道的手动时钟、模拟行情的 A 股）。
// 车道拨到 2026-12-15（周二）北京 15:20：开面板时补跑最近 30 天里之前的交易日（补跑），12-15 还没到 15:35，「现在」写在等收盘；
// 拨到 16:00，服务那一轮就跑 12-15（收盘后），跑完排在最上面、默认展开，三个阶段都有数，最后一次成功换成 12-15；再点「现在跑」多一条手动的。

const BEIJING = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const DAY = '2026-12-15'
const BEFORE = '2026-12-14'

test('车道拨到收盘后：盘后管道补跑之前的交易日、等收盘、15:35 后跑当天，界面写各阶段与最后一次成功', async ({
  page,
}) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 盘后页读本机服务：把页面里的「找服务」交给面板（桌面壳那条路），指向这条车道（同 data-status.spec.ts）。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, {
      katanaDesktop: { service: discover, onServiceChanged: () => () => {}, setAppearance: () => {} },
    })
  })
  await openPanel(page, {
    kind: 'dataStatus',
    symbol: null,
    settings: { page: 'close' },
    toolbar: true,
    width: 1100,
    height: 760,
    time: BEIJING(DAY, '15:20'),
  })

  const runs = page.getByRole('list', { name: '运行记录' })
  const now = page.getByRole('region', { name: '现在' })
  const head = (date: string) => runs.getByRole('button', { name: new RegExp(`^${date} `) })
  // 开面板时补跑之前的交易日：最新的 12-14 排在最上面，标「补跑」，跑完写成功或部分成功
  await expect(head(BEFORE).first()).toContainText('补跑')
  await expect(head(BEFORE).first()).toContainText(/成功|部分成功/, { timeout: 60_000 })
  // 12-15 还没到 15:35：在等收盘；最后一次成功写最新的交易日
  await expect(now).toContainText(`等 ${DAY} 收盘`, { timeout: 30_000 })
  await expect(page.getByText(`最后一次成功：${BEFORE} 的盘后`)).toBeVisible()
  await expect(head(DAY)).toHaveCount(0)

  // 拨到 16:00：服务这一轮就跑 12-15。切一下页再回来（重新读，不等闲着时一分钟一次的读）
  await setTime(page, BEIJING(DAY, '16:00'))
  await page.getByRole('button', { name: '数据集', exact: true }).click()
  await page.getByRole('button', { name: '盘后', exact: true }).click()
  await expect(head(DAY)).toContainText('收盘后自动')
  await expect(head(DAY)).toContainText(/成功|部分成功/, { timeout: 60_000 })
  await expect(page.getByText(`最后一次成功：${DAY} 的盘后`)).toBeVisible()

  // 最新一条默认展开：三个阶段都跑完，取数写取到几只、重算写增强表几行
  const stages = page.getByRole('list', { name: `${DAY} 的各阶段` })
  await expect(stages.getByRole('listitem')).toHaveCount(3)
  await expect(stages).toContainText(/\d+ \/ \d+ 只取到日线/)
  await expect(stages).toContainText(/增强表 \d+ 行 × 37 列/)
  await expect(stages.locator('[data-state="failed"], [data-state="skipped"]')).toHaveCount(0)
  await expect(now).toContainText('最近 30 天的交易日都跑过了')

  // 手动「现在跑」：跑最近一个收了盘的交易日（12-15），同一天后跑的排在前，标「手动」
  await page.getByRole('button', { name: '现在跑' }).click()
  await expect(head(DAY)).toHaveCount(2)
  await expect(head(DAY).first()).toContainText('手动')
  await expect(head(DAY).first()).toContainText(/成功|部分成功/, { timeout: 60_000 })
  expect(errors).toEqual([])
})
