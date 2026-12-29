// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { openApp } from './enter-app'
import { openPaperForm } from './journeys/agent-kit'

// 打板（#2453）：从全新的浏览器起，开一个 A 股模拟账户，在「打板」面板里设账户与总额、从示例改出一条规则、开着它选票，
// 草稿写好后逐张看过再确认，委托进模拟账户；封着只排队，打开了才成交，到收盘没成交的撤掉，第二个交易日看溢价。
// 票由车道的模拟 A 股给（packages/service/src/dev/sim-ashare-universe.ts）：2026-11-03 首板、9:45 到 10:00 首封、不是 20cm 的两只：
// 000723 封死到收盘；002095 在 10:50 打开、10:54 封回。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const at = (text: string) => Date.parse(`${text}+08:00`)
const MORNING = at('2026-11-03T10:05:00')
const OPENED = '002095'
const SEALED = '000723'

const test = base.extend<{ lane: Lane }>({
  baseURL: APP_ORIGIN,
  viewport: { width: 1600, height: 1000 },
  lane: async ({ page }, use) => {
    const lane = await lanes.create(MORNING, { fullMarket: true })
    await page.addInitScript((endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    }, lane.endpoint)
    await page.clock.setFixedTime(MORNING)
    page.setDefaultTimeout(15_000)
    await use(lane)
    await lanes.remove(lane).catch(() => {})
  },
})

async function setTime(page: Page, lane: Lane, time: number) {
  await lanes.setTime(lane, time)
  await page.clock.setFixedTime(time)
}

/** 时钟从 from 起一次走 step 毫秒，直到 done 通过：行情与每 30 秒一遍的选票都按车道的时钟走。 */
async function walk(page: Page, lane: Lane, from: number, step: number, done: () => Promise<void>) {
  let now = from
  await setTime(page, lane, now)
  await expect(async () => {
    now += step
    await setTime(page, lane, now)
    await done()
  }).toPass({ timeout: 45_000 })
}

/** 连上模拟行情、开 A 股模拟账户、打开「打板」面板、设账户与总额。 */
async function openLimitUp(page: Page) {
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await page.getByRole('button', { name: /个连接/ }).click()
  await page.getByRole('button', { name: '管理连接…' }).click()
  const dialog = page.getByRole('dialog', { name: '连接管理' })
  await dialog.getByRole('navigation', { name: '连接分类' }).getByRole('button', { name: '连接' }).click()
  await openPaperForm(dialog)
  const paper = dialog.getByRole('region', { name: '模拟盘' })
  await paper.getByRole('textbox', { name: '模拟盘账户名' }).fill('打板练习')
  await paper.getByRole('button', { name: '开模拟盘账户' }).click()
  await dialog.getByRole('button', { name: '设置 打板练习' }).click()
  await expect(dialog.getByText(/佣金万.*印花税万/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '交易', exact: true }).click()
  // 命令搜索里搜「打板」打开面板
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: '命令搜索' })
  await search.getByRole('combobox').fill('打板')
  await search.getByRole('option', { name: /打板/ }).first().click()
  const main = page.getByRole('main')
  const panel = main.getByRole('region', { name: /^打板/ }).first()
  await expect(panel.getByText('只进本机 A 股模拟账户，不点确认不下单')).toBeVisible()
  await panel.getByRole('combobox', { name: '下到哪个模拟账户' }).click()
  await page.getByRole('option', { name: '打板练习' }).click()
  await panel.getByRole('textbox', { name: '一天最多下（元）' }).fill('60000')
  await panel.getByRole('button', { name: '存下' }).click()
  await expect(panel.getByRole('button', { name: '存下' })).toBeDisabled()
  return panel
}

/** 从示例改出一条规则：首封 9:45 到 10:00、炸板不限、单票 2 万；存下来是关着的。 */
async function addRule(page: Page, panel: ReturnType<Page['locator']>) {
  await panel.getByRole('button', { name: '示例：首板排队' }).click()
  const dialog = page.getByRole('dialog', { name: '打板规则' })
  await dialog.getByRole('button', { name: '存规则' }).click()
  await expect(dialog.getByText(/标红的几项填得不对/)).toBeVisible()
  await dialog.getByRole('textbox', { name: '封单占流通至少（%）' }).fill('0.3')
  await dialog.getByRole('textbox', { name: '首封不早于' }).fill('09:45')
  await dialog.getByRole('textbox', { name: '首封不晚于' }).fill('10:00')
  await dialog.getByRole('textbox', { name: '炸板最多几次' }).fill('')
  await dialog.getByRole('textbox', { name: '单票金额（元）' }).fill('20000')
  return dialog
}

test('打板走一遍：规则选票写草稿，人点了才下到模拟账户，打开了才成交，次日看溢价', async ({ page, lane }, info) => {
  test.setTimeout(240_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' })

  const panel = await openLimitUp(page)
  const rules = panel.getByRole('region', { name: '选票规则' })
  const drafts = panel.getByRole('region', { name: '草稿单' })
  const placed = panel.getByRole('region', { name: '下过的' })

  await test.step('1. 示例改成自己的规则：单票金额没填存不了；存下是关着的，先选一遍只列票、不写单。', async () => {
    await shot('01-empty')
    const dialog = await addRule(page, panel)
    await shot('02-rule-form')
    await dialog.getByRole('button', { name: '存规则' }).click()
    await expect(dialog).toBeHidden()
    const toggle = rules.getByRole('switch', { name: '开着「示例：首板排队」' })
    await expect(toggle).not.toBeChecked()
    await rules.getByRole('button', { name: '现在选一遍' }).click()
    await expect(rules.getByText(/按 11-03 10:05 的表选出 2 只/)).toBeVisible()
    await expect(rules.getByText('规则没开，只列票')).toHaveCount(2)
    await expect(drafts.getByText('0 张等确认')).toBeVisible()
    await shot('03-candidates')
    await toggle.click()
    await expect(toggle).toBeChecked()
  })

  await test.step('2. 开着以后自动写两张草稿，占用、涨跌停、整手、T+1、时刻都写明；没有任何委托。', async () => {
    await walk(page, lane, MORNING, 31_000, () =>
      expect(drafts.getByText('2 张等确认')).toBeVisible({ timeout: 1_500 }),
    )
    for (const code of [OPENED, SEALED]) {
      const draft = drafts.getByRole('listitem').filter({ hasText: code })
      await expect(draft).toContainText(/买 \d00 股 × [\d.]+/)
      await expect(draft).toContainText(/占用 [\d,.]+ 元，含费用/)
      await expect(draft).toContainText(/封着 · 涨停 [\d.]+，跌停 [\d.]+ · 100 股一手，整手 · T\+1/)
      await expect(draft).toContainText('有效到 15:00')
    }
    await expect(placed.getByText('还没有下过。')).toBeVisible()
    await shot('04-drafts')
  })

  await test.step('3. 勾两张一起看：逐张列明；脚本派发的点击不算，人点了才下。封着只排队。', async () => {
    await drafts.getByRole('button', { name: '全选' }).click()
    await drafts.getByRole('button', { name: '去确认 2 张…' }).click()
    const dialog = page.getByRole('dialog', { name: '确认打板草稿' })
    const confirm = dialog.getByRole('button', { name: /^确认下 2 张 · 占用 [\d,.]+ 元$/ })
    await expect(confirm).toBeEnabled()
    await expect(dialog.getByText(/^下到模拟盘 · 打板练习 · 单号 [0-9a-f]{8}$/)).toHaveCount(2)
    await shot('05-confirm')
    await confirm.dispatchEvent('click')
    await expect(confirm).toBeEnabled()
    await expect(placed.getByText('还没有下过。')).toBeAttached()
    await confirm.click()
    await expect(dialog.getByRole('status')).toHaveText(/^2 张已下到模拟账户，占用 [\d,.]+ 元。/)
    await expect(placed.getByText('排着队，还没成交')).toHaveCount(2)
    await shot('06-placed')
    await dialog.getByRole('button', { name: '关上' }).click()
    await expect(dialog).toBeHidden()
  })

  await test.step('4. 模拟账户里看得到这两笔委托。', async () => {
    const account = page.getByRole('main').getByRole('region', { name: /^账户/ })
    await account.getByRole('tab', { name: /^当前委托/ }).click()
    await expect(account.getByRole('row', { name: new RegExp(OPENED) })).toHaveCount(1)
    await expect(account.getByRole('row', { name: new RegExp(SEALED) })).toHaveCount(1)
  })

  const row = (code: string) => placed.getByRole('row').filter({ hasText: code })
  await test.step('5. 10:50 打开的那只成交，封死的那只还排着；到收盘没成交的撤掉。', async () => {
    // 打开前五秒：行情推过几笔了，两只都还排着（没有提前成交）
    await setTime(page, lane, at('2026-11-03T10:49:50'))
    await expect(page.getByText('UTC 02:49:50')).toBeVisible()
    await setTime(page, lane, at('2026-11-03T10:49:55'))
    await expect(page.getByText('UTC 02:49:55')).toBeVisible()
    await expect(placed.getByText('排着队，还没成交')).toHaveCount(2)
    await walk(page, lane, at('2026-11-03T10:49:55'), 5_000, () =>
      expect(row(OPENED)).toContainText(/\d00 股 × [\d.]+.*还没到/, { timeout: 1_500 }),
    )
    await expect(row(SEALED)).toContainText('排着队，还没成交')
    await shot('07-opened-filled')
    await walk(page, lane, at('2026-11-03T14:59:50'), 5_000, () =>
      expect(row(SEALED)).toContainText('撤了，没成交', { timeout: 1_500 }),
    )
  })

  await test.step('6. 第二个交易日：先有开盘溢价，收盘后有收盘溢价；没成交的不写。', async () => {
    const premium = /[+-]?\d+\.\d\d%/
    await walk(page, lane, at('2026-11-04T09:32:00'), 31_000, () =>
      expect(row(OPENED).getByRole('cell').nth(4)).toHaveText(premium, { timeout: 1_500 }),
    )
    await expect(row(OPENED).getByRole('cell').nth(5)).toHaveText('还没到')
    await walk(page, lane, at('2026-11-04T15:06:00'), 31_000, () =>
      expect(row(OPENED).getByRole('cell').nth(5)).toHaveText(premium, { timeout: 1_500 }),
    )
    await expect(row(SEALED).getByRole('cell').nth(4)).toHaveText('—')
    await shot('08-premium')
  })
  expect(errors).toEqual([])
})

test('打板草稿写好以后板打开了：不下，写明变了什么；没封回去再勾也不下，封回去、重新看过才能下', async ({
  page,
  lane,
}, info) => {
  test.setTimeout(180_000)
  const panel = await openLimitUp(page)
  const dialog = await addRule(page, panel)
  await dialog.getByRole('button', { name: '存规则' }).click()
  await panel.getByRole('switch', { name: '开着「示例：首板排队」' }).click()
  const drafts = panel.getByRole('region', { name: '草稿单' })
  await walk(page, lane, MORNING, 31_000, () => expect(drafts.getByText('2 张等确认')).toBeVisible({ timeout: 1_500 }))

  // 确认框开着的时候 002095 打开了：点确认，服务再核对一遍，那张不下。
  await drafts.getByRole('listitem').filter({ hasText: OPENED }).getByRole('checkbox').click()
  await drafts.getByRole('button', { name: '去确认 1 张…' }).click()
  const confirm = page.getByRole('dialog', { name: '确认打板草稿' })
  await expect(confirm.getByRole('button', { name: /^确认下 1 张/ })).toBeEnabled()
  await setTime(page, lane, at('2026-11-03T10:51:05'))
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText(/跟你刚才看的不一样了，看过再勾上：封没封变了 · 已经不符合规则/)).toBeVisible()
  await expect(confirm.getByRole('checkbox')).not.toBeChecked()
  await expect(confirm.getByRole('button', { name: '没有勾选' })).toBeDisabled()
  await expect(panel.getByRole('region', { name: '下过的' }).getByText('还没有下过。')).toBeAttached()
  await page.screenshot({ path: info.outputPath('09-changed.png') })

  // 还打开着：再勾上也不下。
  await confirm.getByRole('checkbox').click()
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText('这只票现在不符合写它的规则，不下单')).toBeVisible()

  // 10:54 封回去了：先写明又变了，看过、重新勾上再点，这回下。
  await setTime(page, lane, at('2026-11-03T10:55:05'))
  await confirm.getByRole('checkbox').click()
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText(/看过再勾上：封没封变了 · /)).toBeVisible()
  await confirm.getByRole('checkbox').click()
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText('已下到模拟账户', { exact: true })).toBeVisible()
  await confirm.getByRole('button', { name: '关上' }).click()
  await expect(panel.getByRole('region', { name: '下过的' }).getByRole('row').filter({ hasText: OPENED })).toHaveCount(
    1,
  )

  // 丢掉的今天不再写。
  await drafts.getByRole('listitem').filter({ hasText: SEALED }).getByRole('button', { name: '丢掉' }).click()
  await expect(drafts.getByText(/今天作废的：.*丢掉了/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('10-discarded.png') })
})

test('报价是旧的：确认不下，写明行情停在几点', async ({ page, lane }, info) => {
  test.setTimeout(180_000)
  const panel = await openLimitUp(page)
  const dialog = await addRule(page, panel)
  await dialog.getByRole('button', { name: '存规则' }).click()
  await panel.getByRole('switch', { name: '开着「示例：首板排队」' }).click()
  const drafts = panel.getByRole('region', { name: '草稿单' })
  await walk(page, lane, MORNING, 31_000, () => expect(drafts.getByText('2 张等确认')).toBeVisible({ timeout: 1_500 }))
  await drafts.getByRole('listitem').filter({ hasText: OPENED }).getByRole('checkbox').click()
  await drafts.getByRole('button', { name: '去确认 1 张…' }).click()
  const confirm = page.getByRole('dialog', { name: '确认打板草稿' })
  await expect(confirm.getByRole('button', { name: /^确认下 1 张/ })).toBeEnabled()

  await lanes.setQuoteTime(lane, at('2026-11-02T14:00:00'))
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText(/的行情是 2026-11-02 的，不是今天的，不下单/)).toBeVisible()
  await expect(confirm.getByRole('checkbox')).not.toBeChecked()
  await expect(panel.getByRole('region', { name: '下过的' }).getByText('还没有下过。')).toBeAttached()
  await page.screenshot({ path: info.outputPath('11-stale-quote.png'), animations: 'disabled' })
})

test('断线：点了确认没等到回答就写明结果未知，连回来查到结果；填到一半的规则不丢', async ({ page, lane }, info) => {
  test.setTimeout(180_000)
  // 页面与服务之间隔一层：确认下成了、回答还没到页面就断开（answered），或者确认没交给服务就断开（lose），再决定放不放它连回来。
  let cut = false
  let held = false
  let onConfirm: 'answered' | 'lose' | null = null
  const open = new Set<WebSocketRoute>()
  const { host } = new URL(lane.endpoint.url)
  await page.routeWebSocket(
    (url) => url.host === host,
    (socket) => {
      if (cut) return void socket.close()
      const server = socket.connectToServer()
      open.add(socket)
      socket.onMessage((data) => {
        const confirming = onConfirm !== null && String(data).includes('limitup.confirm')
        if (confirming && onConfirm === 'answered') held = true
        if (confirming && onConfirm === 'lose') drop()
        else server.send(data)
      })
      server.onMessage((data) => {
        if (!held) return socket.send(data)
        // 确认发出去以后服务说的都不给页面（推送里也看得出下成了），等服务答完再断
        if (!String(data).includes('"result":"placed"')) return
        held = false
        drop()
      })
    },
  )
  const drop = () => {
    cut = true
    for (const socket of open) void socket.close()
    open.clear()
  }

  const panel = await openLimitUp(page)
  const rules = panel.getByRole('region', { name: '选票规则' })
  const lost = panel.getByText(/^连接断了：/)
  const dialog = await addRule(page, panel)
  drop()
  await expect(lost).toBeAttached({ timeout: 20_000 })
  await expect(dialog.getByRole('textbox', { name: '单票金额（元）' })).toHaveValue('20000')
  cut = false
  await expect(lost).toHaveCount(0, { timeout: 60_000 })
  await expect(dialog.getByRole('textbox', { name: '封单占流通至少（%）' })).toHaveValue('0.3')
  await dialog.getByRole('button', { name: '存规则' }).click()
  await rules.getByRole('switch', { name: '开着「示例：首板排队」' }).click()
  const drafts = panel.getByRole('region', { name: '草稿单' })
  await walk(page, lane, MORNING, 31_000, () => expect(drafts.getByText('2 张等确认')).toBeVisible({ timeout: 1_500 }))

  await drafts.getByRole('listitem').filter({ hasText: SEALED }).getByRole('checkbox').click()
  await drafts.getByRole('button', { name: '去确认 1 张…' }).click()
  const confirm = page.getByRole('dialog', { name: '确认打板草稿' })
  await expect(confirm.getByRole('button', { name: /^确认下 1 张/ })).toBeEnabled()
  onConfirm = 'answered'
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText(/^连接断了，这次确认的结果未知。.*下过的/)).toBeVisible({ timeout: 20_000 })
  await expect(confirm.getByRole('button', { name: /^确认下/ })).toHaveCount(0)
  await expect(lost).toBeAttached({ timeout: 20_000 })
  await expect(panel.getByText('只进本机 A 股模拟账户，不点确认不下单')).toBeAttached()
  await page.screenshot({ path: info.outputPath('12-disconnected.png'), animations: 'disabled' })

  cut = false
  await expect(confirm.getByText('连上以后查到了：已下到模拟账户')).toBeVisible({ timeout: 60_000 })
  await expect(panel.getByRole('region', { name: '下过的' }).getByRole('row').filter({ hasText: SEALED })).toHaveCount(
    1,
  )
  await page.screenshot({ path: info.outputPath('13-reconnected.png'), animations: 'disabled' })
  await confirm.getByRole('button', { name: '关上' }).click()

  // 这次确认没到服务就断了：连上以后还是草稿，重新勾上再下，写的是这一次的结果。
  await drafts.getByRole('listitem').filter({ hasText: OPENED }).getByRole('checkbox').click()
  await drafts.getByRole('button', { name: '去确认 1 张…' }).click()
  await expect(confirm.getByRole('button', { name: /^确认下 1 张/ })).toBeEnabled()
  onConfirm = 'lose'
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText(/^连接断了，这次确认的结果未知。/)).toBeVisible({ timeout: 20_000 })
  onConfirm = null
  cut = false
  await expect(confirm.getByText(/^连上以后看到的还是草稿/)).toBeVisible({ timeout: 60_000 })
  await confirm.getByRole('checkbox').click()
  await confirm.getByRole('button', { name: /^确认下 1 张/ }).click()
  await expect(confirm.getByText('已下到模拟账户', { exact: true })).toBeVisible()
  await expect(confirm.getByText(/连上以后/)).toHaveCount(0)
})
