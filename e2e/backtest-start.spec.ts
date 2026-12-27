// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../packages/service/src/dev/fake-engine'
import { expect, openApp, test as base } from './journeys/okx'
import checked from '../src/panels/backtest/tsmom-engine.json' with { type: 'json' }

// 从回测到运行（#3198）：假 OKX 的 BTC 永续 1 分钟上回测时间序列动量，点「启动」，到运行中心核对后真的建出实例。
// 引擎是测试进程里的假桥，策略清单照 k-atana 的 crypto_tsmom（attach.form_schema 只列 strategy.toml 里的标量参数），版本和说明取对照数据那一份。

const VERSION = checked.version
const TYPES = {
  instrument_id: { type: 'string', default: 'BTC-USDT-SWAP.OKX' },
  capital: { type: 'string', default: '200' },
  lookback: { type: 'integer', default: 28 },
  sides: { type: 'string', default: 'long', enum: ['long', 'both'] },
  vol_target: { type: 'string', default: '0.20' },
  vol_window: { type: 'integer', default: 30 },
  max_leverage: { type: 'string', default: '1' },
  bar: { type: 'string', default: '1-DAY-LAST-EXTERNAL' },
}
const PROPERTIES = Object.fromEntries(
  Object.entries(TYPES).map(([key, type]) => {
    const [title, unit, description] = checked.declared.params[key as keyof typeof TYPES]
    return [key, { ...type, title, ...(unit ? { unit } : {}), ...(description ? { description } : {}) }]
  }),
)

const catalog = (version = VERSION, properties: Record<string, unknown> = PROPERTIES, id = 'crypto_tsmom') => ({
  v: 2,
  type: 'catalog',
  strategies: [
    {
      id,
      name: '时间序列动量',
      version,
      status: 'research',
      markets: ['crypto'],
      summary: checked.declared.summary,
      params_schema: { type: 'object', properties },
      instrument_param: 'instrument_id',
      attachable: true,
    },
  ],
  venues: [{ account: 'OKX-001', exec: 'sandbox', venue: 'OKX', market: 'crypto', instruments: ['BTC-USDT-SWAP.OKX'] }],
})

const push = (engine: FakeEngine) =>
  engine.push(
    bridgeFrame({
      engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: Date.now() },
      instances: engine.instances,
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
    }),
  )

const test = base.extend<{ engine: FakeEngine & { running: boolean }; engineRunning: boolean }>({
  engineRunning: [true, { option: true }],
  engine: async ({ engineRunning }, use) => {
    const engine = Object.assign(await startFakeEngine(), { running: engineRunning })
    engine.instances = []
    engine.catalog = catalog()
    // 真引擎每 0.5 秒推一帧；停推界面就算「没有回音」。
    const beat = setInterval(() => engine.running && push(engine), 500)
    await use(engine)
    clearInterval(beat)
    await engine.close()
  },
  engineUrl: async ({ engine }, use) => use(engine.url),
})

/** 开回测面板、跑动量（OKX 公开行情不用先连）。图是模板带的 1 分钟，frame 先换周期。 */
async function runBacktest(page: Page, frame?: string) {
  await openApp(page)
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: /^从模板新建/ }).click()
  await page.getByRole('menu', { name: '从模板新建' }).getByRole('menuitem', { name: '量化研究' }).click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  if (frame) await page.getByRole('button', { name: frame, exact: true }).first().click()
  await report.getByRole('button', { name: /回测时间序列动量|并回测/ }).click()
  await report.getByRole('button', { name: '运行详情' }).click({ timeout: 60_000 })
  await expect(report.getByRole('button', { name: '启动', exact: true })).toBeEnabled({ timeout: 60_000 })
  return report
}

async function openOptimization(report: Locator) {
  await report.locator('.kc-tester-tabs [data-active="true"]').getByRole('button', { name: '策略菜单' }).click()
  await report.getByRole('menuitem', { name: '参数优化' }).click()
  await expect(report.getByRole('button', { name: '运行详情' })).toHaveAttribute('aria-expanded', 'false')
}

/** 跑完动量，点「启动」。 */
async function startFromBacktest(page: Page, frame?: string) {
  const report = await runBacktest(page, frame)
  await report.getByRole('button', { name: '启动', exact: true }).click()
}

const dialogOf = (page: Page) => page.getByRole('dialog', { name: '启动策略' })
/** 回撤线要填数或选「不设」，表单不代填。 */
const setDrawdown = (page: Page) => dialogOf(page).getByLabel('回撤线', { exact: false }).fill('100')
const shot = (page: Page, name: string) =>
  process.env.SHOTS
    ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: 'disabled' })
    : Promise.resolve()

for (const [frame, bar] of [
  [undefined, '1-MINUTE-LAST-EXTERNAL'],
  // 5 分钟是图表的默认周期，存着的设置里省掉了它。
  ['5m', '5-MINUTE-LAST-EXTERNAL'],
  ['1h', '1-HOUR-LAST-EXTERNAL'],
  // 日线就是引擎的默认值，不送。
  ['D', undefined],
] as const)
  test(`backtest-start：引擎现在的版本能从回测启动，带上回测的本金、周期与参数（${bar ?? '日线'}）`, async ({
    page,
    engine,
    rig: _rig,
  }) => {
    test.setTimeout(150_000)
    await startFromBacktest(page, frame)
    const dialog = dialogOf(page)
    await expect(dialog).toContainText(`时间序列动量 · ${VERSION}`)
    await shot(page, 'start-same-version')
    await setDrawdown(page)
    await dialog.getByRole('button', { name: '启动', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(engine.commands).toContainEqual(
      expect.objectContaining({
        type: 'instance.create',
        catalog_id: 'crypto_tsmom',
        instrument: 'BTC-USDT-SWAP.OKX',
        params: expect.objectContaining({
          lookback: 1,
          vol_window: 2,
          capital: '1000',
        }),
      }),
    )
    const sent = (engine.commands as { type: string; params?: { bar?: string } }[]).find(
      (command) => command.type === 'instance.create',
    )
    expect(sent?.params?.bar).toBe(bar)
    await expect(page.getByRole('region', { name: /^运行中心/ })).toContainText('ct_btc')
    await shot(page, 'started')
  })

test('backtest-start：不能启动时按钮灰着、写明差什么，点旁边的按钮就补上，1 小时和 1 分钟带着自己的周期启动', async ({
  page,
  engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  const report = await runBacktest(page, '1h')
  const start = report.getByRole('button', { name: '启动', exact: true })
  const blockers = report.getByRole('list', { name: '还不能启动' })
  await expect(blockers).toHaveCount(0)
  // 页头的「不能启动」是个短标签：点开才看得到全文和能补的按钮（已经开着就不再点）。
  const openBlockers = async () => {
    const tag = report.getByRole('button', { name: /^不能启动/ })
    if ((await tag.getAttribute('aria-expanded')) !== 'true') await tag.click()
  }

  // 离场规则引擎没有：说明白，一下清掉。填滑点不拦。
  await report.getByRole('button', { name: '回测参数' }).click()
  for (const [name, value] of [
    ['止损（持仓成本下方 %）', '3'],
    ['滑点（最小价位的跳数）', '2'],
  ] as const) {
    const box = report.getByRole('spinbutton', { name })
    await box.fill(value)
    await box.press('Enter')
  }
  await expect(start).toBeDisabled()
  await openBlockers()
  await expect(blockers).toContainText('引擎没有止损、止盈和最长持有')
  await shot(page, 'blocked-exits')
  await blockers.getByRole('button', { name: '清掉离场规则' }).click()
  await expect(blockers).toHaveCount(0, { timeout: 30_000 })
  await expect(start).toBeEnabled()
  await report.getByRole('button', { name: '成本口径' }).click()
  await expect(report.locator('[data-costs]')).toContainText('滑点 2 跳')

  // 进入参数优化后重新展开详情，启动仍灰着，说明用哪组。
  await openOptimization(report)
  await report.getByRole('button', { name: '运行详情' }).click()
  await expect(start).toBeDisabled()
  await expect(report.getByText('启动用的是图上那组参数')).toBeVisible()
  await report.getByRole('button', { name: '概览', exact: true }).click()

  // OKX 没有 7 分钟的实时 K 线，引擎跑不了：换成 1 分钟。
  const area = (await page.locator('canvas').first().boundingBox())!
  await page.mouse.click(area.x + 300, area.y + 200)
  await page.keyboard.press('7')
  const box = page.getByRole('textbox', { name: '周期' })
  await box.press('Enter')
  await openBlockers()
  await expect(blockers).toContainText('引擎跑不了图上这个周期')
  await expect(start).toBeDisabled()
  await shot(page, 'blocked-timeframe')
  await blockers.getByRole('button', { name: '1 分钟' }).click()
  await expect(start).toBeEnabled({ timeout: 60_000 })
  await start.click()
  await expect(dialogOf(page)).toContainText(`时间序列动量 · ${VERSION}`)
  await setDrawdown(page)
  await dialogOf(page).getByRole('button', { name: '启动', exact: true }).click()
  await expect(dialogOf(page)).toHaveCount(0)
  expect(engine.commands).toContainEqual(
    expect.objectContaining({
      type: 'instance.create',
      params: expect.objectContaining({ bar: '1-MINUTE-LAST-EXTERNAL' }),
    }),
  )
})

test('backtest-start：选中一笔成交再改成本，重算完之前写着「正在重算」点不了，算完照常能启动', async ({
  page,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  const report = await runBacktest(page, '1h')
  await report.getByRole('button', { name: '交易', exact: true }).click()
  await report
    .getByRole('table', { name: /^已平仓 · [1-9]\d*$/ })
    .getByRole('row')
    .nth(1)
    .click()
  await expect(page.getByRole('button', { name: '取消交易定位' })).toBeVisible()
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/research/backtest', async (route) => {
    await held
    await route.continue()
  })
  await report.getByRole('button', { name: '回测参数' }).click()
  const slip = report.getByRole('spinbutton', { name: '滑点（最小价位的跳数）' })
  await slip.fill('2')
  await slip.press('Enter')
  await expect(report.getByRole('button', { name: '正在重算', exact: true })).toBeDisabled()
  release()
  await expect(report.getByRole('button', { name: '启动', exact: true })).toBeEnabled({ timeout: 30_000 })
  await report.getByRole('button', { name: '成本口径' }).click()
  await expect(report.locator('[data-costs]')).toContainText('滑点 2 跳')
})

test('backtest-start：参数优化挑出来的参数用回图上，照样过引擎的参数检查再启动（#1105）', async ({
  page,
  engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  const report = await runBacktest(page)
  await openOptimization(report)
  // 只留一组：回看 3 根、波动窗口 4 根。
  const ranges = report.getByRole('group', { name: '参数范围' })
  for (const [name, value] of [
    ['回看根数', '3'],
    ['波动窗口', '4'],
  ] as const)
    for (const field of ['从', '到']) {
      const box = ranges.getByRole('spinbutton', { name: `${name} ${field}`, exact: true })
      await box.fill(value)
      await box.press('Enter')
    }
  await expect(report.getByTestId('optimize-count')).toContainText('1 组')
  await report.getByRole('button', { name: '开始优化' }).click()
  await expect(report.getByRole('group', { name: '参数优化进度' })).toContainText('优化完成', { timeout: 60_000 })
  await report.getByRole('button', { name: '用这组参数' }).click()
  await expect(report.getByRole('button', { name: '图上正用着这组' })).toBeVisible({ timeout: 30_000 })
  await report.getByRole('button', { name: '概览', exact: true }).click()
  await report.getByRole('button', { name: '运行详情' }).click()
  await expect(report.getByText('图上的动量策略是旧版本或改过的脚本')).toHaveCount(0)
  await report.getByRole('button', { name: '回测参数' }).click()
  await expect(report.getByText('回看 3 根 · 波动窗口 4 根')).toBeVisible()
  await expect(report.getByText('逐根对过仓位')).toBeVisible()
  await shot(page, 'tuned-report')
  await report.getByRole('button', { name: '启动', exact: true }).click()
  const dialog = dialogOf(page)
  await expect(dialog).toContainText(`时间序列动量 · ${VERSION}`)
  await shot(page, 'tuned-start')
  await setDrawdown(page)
  await dialog.getByRole('button', { name: '启动', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  // 跟引擎默认一样的（最大杠杆）不送。
  expect(engine.commands).toContainEqual(
    expect.objectContaining({
      type: 'instance.create',
      params: expect.objectContaining({ lookback: 3, vol_window: 4, vol_target: '0.2' }),
    }),
  )
  // 图改了周期：摘要里写着试过几组、样本怎么切。
  const running = page.url()
  await page.goBack()
  await page.getByRole('button', { name: '1h', exact: true }).first().click()
  await page.goto(running)
  await page.getByRole('button', { name: /^启动时的回测：/ }).click()
  const summary = page.getByRole('dialog', { name: '启动时的回测' })
  await expect(summary).toContainText('试过 1 组')
  await expect(summary).toContainText('留着核对的')
  await shot(page, 'tuned-summary')
})

test('backtest-start：回撤线要明确选；实例带着那份回测，点它回到报告，图改了就看存下的摘要', async ({
  page,
  engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(dialog.getByRole('group', { name: /^额度/ })).toContainText(/这份回测的最大回撤：[\d.]+ USDT · [\d.]+%/)
  await expect(dialog.getByText('触线后暂停')).toHaveCount(1)
  await expect(dialog.getByText('下单前拦')).toHaveCount(2)
  await expect(start).toBeEnabled()
  await start.click()
  await expect(dialog.getByRole('alert')).toHaveText('填一个金额，或选「不设」')
  expect(engine.instances).toEqual([])
  await shot(page, 'line-required')
  await dialog.getByRole('checkbox', { name: '不设' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByLabel('回撤线', { exact: true })).toBeDisabled()
  await shot(page, 'line-none')
  await start.click()
  await expect(dialog).toHaveCount(0)
  const center = page.getByRole('region', { name: /^运行中心/ })
  const origin = center.getByRole('button', { name: /^启动时的回测：收益 .+%，最大回撤 .+%$/ })
  await origin.scrollIntoViewIfNeeded()
  await shot(page, 'origin-row')
  const running = page.url()

  await origin.click()
  const report = page.getByRole('region', { name: /^图表脚本回测/ })
  await report.getByRole('button', { name: '运行详情' }).click({ timeout: 60_000 })
  await expect(report.getByTestId('backtest-span')).toBeVisible({ timeout: 60_000 })
  await expect(report.getByRole('button', { name: '启动', exact: true })).toBeEnabled({ timeout: 60_000 })
  expect(page.url()).not.toBe(running)
  await shot(page, 'origin-report')

  // 图换了周期，已经不是那份回测。
  await page.getByRole('button', { name: '1h', exact: true }).first().click()
  await expect(report.getByTestId('backtest-span')).toContainText('1 小时', { timeout: 60_000 })
  engine.instances.push({ ...engine.instances[0]!, id: 'Trend-manual' })
  await page.goto(running)
  await expect(center.getByTitle('启动时的回测：没有回测记录')).toHaveCount(1)
  await origin.click()
  const summary = page.getByRole('dialog', { name: '启动时的回测' })
  await expect(summary).toContainText('BTC-USDT-SWAP.OKX · 1 分钟')
  await expect(summary).toContainText('手续费')
  await expect(summary).toContainText('最大回撤')
  expect(page.url()).toBe(running)
  await shot(page, 'origin-summary')
  await page.keyboard.press('Escape')

  // 别处改了参数：那一行写明跟启动时不同。
  const note = center.getByTitle('参数改过，跟启动时不同')
  await expect(note).toHaveCount(0)
  engine.instances[0]!.params = { ...engine.instances[0]!.params, lookback: 5 }
  await expect(note).toHaveCount(1)
  await expect(center.getByTitle('启动后没核对参数')).toHaveCount(0)
  await shot(page, 'params-changed')
})

for (const [name, version, message] of [
  ['old-rule', checked.versions.different[0]!, '的规则跟回测不同'],
  ['unknown-rule', '0123456789ab', '认不出引擎（版本 0123456789ab）用哪套规则'],
] as const)
  test(`backtest-start：引擎的规则不同或认不出，说清差别，勾了才能启动（#3220，${name}）`, async ({
    page,
    engine,
    rig: _rig,
  }) => {
    test.setTimeout(150_000)
    engine.catalog = catalog(version)
    await startFromBacktest(page, '1h')
    const dialog = dialogOf(page)
    const differences = dialog.getByRole('group', { name: '跟回测的差别' })
    await expect(differences).toContainText(message)
    await expect(differences).toContainText('√8760')
    const start = dialog.getByRole('button', { name: '启动', exact: true })
    await expect(start).toBeDisabled()
    await differences.scrollIntoViewIfNeeded()
    await shot(page, name)
    await differences.getByRole('checkbox', { name: '我知道有差别，仍要启动' }).click()
    await setDrawdown(page)
    await start.click()
    await expect(dialog).toHaveCount(0)
    expect(engine.instances).toMatchObject([{ catalog_id: 'crypto_tsmom', catalog_version: version }])
  })

test('backtest-start：引擎升版又多了参数，列出差别，勾了才能启动', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  engine.catalog = catalog('1.1.0', {
    ...PROPERTIES,
    signal: { type: 'string', default: 'ewmac', title: '信号' },
  })
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const differences = dialog.getByRole('group', { name: '跟回测的差别' })
  await expect(differences).toContainText('引擎多了参数「信号」，默认 ewmac，回测没有算它')
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeDisabled()
  await differences.scrollIntoViewIfNeeded()
  await shot(page, 'differences')
  await differences.getByRole('checkbox', { name: '我知道有差别，仍要启动' }).click()
  await setDrawdown(page)
  await start.click()
  await expect(dialog).toHaveCount(0)
  expect(engine.instances).toMatchObject([{ catalog_id: 'crypto_tsmom', catalog_version: '1.1.0' }])
})

test('backtest-start：填表时引擎几秒没回音，表单和勾选都留着，只是先不能启动', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  engine.catalog = catalog('1.1.0', {
    ...PROPERTIES,
    signal: { type: 'string', default: 'ewmac', title: '信号' },
  })
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const accept = dialog.getByRole('checkbox', { name: '我知道有差别，仍要启动' })
  await dialog.getByLabel('实例名', { exact: true }).fill('mine')
  await accept.click()
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeEnabled()
  engine.running = false
  await expect(start).toBeDisabled({ timeout: 10_000 })
  await expect(dialog.getByRole('status')).toContainText('引擎')
  await shot(page, 'engine-silent')
  engine.running = true
  await expect(start).toBeEnabled()
  await expect(accept).toBeChecked()
  await setDrawdown(page)
  await start.click()
  await expect(dialog).toHaveCount(0)
  expect(engine.commands).toContainEqual(expect.objectContaining({ type: 'instance.create', id: 'mine' }))
})

test('backtest-start：填表时引擎断线重连，第一帧到之前表单也留着', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const name = dialog.getByLabel('实例名', { exact: true })
  await name.fill('mine')
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeEnabled()
  engine.drop()
  await expect(start).toBeDisabled()
  await expect(start).toBeEnabled({ timeout: 15_000 })
  await expect(name).toHaveValue('mine')
})

test('backtest-start：引擎恢复了，清单还没重新读到之前不能启动', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  await dialog.getByLabel('实例名', { exact: true }).fill('mine')
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeEnabled()
  engine.running = false
  await expect(start).toBeDisabled({ timeout: 10_000 })
  // 恢复以后来问清单，先压着不答
  let asked = 0
  Object.defineProperty(engine, 'catalog', {
    get: () => {
      asked += 1
      return { type: 'ack', cmd: 'noop', ok: true } // 跟清单无关的一帧
    },
  })
  engine.running = true
  await expect.poll(() => asked).toBe(1)
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await expect(start).toBeDisabled()
  engine.push(catalog())
  await expect(start).toBeEnabled()
})

test('backtest-start：填表时引擎重启换了清单，之前勾的不算数，要重新确认', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  const signal = { type: 'string', default: 'ewmac', title: '信号' }
  engine.catalog = catalog('1.1.0', { ...PROPERTIES, signal })
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const accept = dialog.getByRole('checkbox', { name: '我知道有差别，仍要启动' })
  await accept.click()
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeEnabled()
  engine.running = false
  await expect(start).toBeDisabled({ timeout: 10_000 })
  engine.catalog = catalog('1.2.0', { ...PROPERTIES, signal, stop: { type: 'string', default: '3', title: '止损' } })
  engine.running = true
  await expect(dialog.getByRole('group', { name: '跟回测的差别' })).toContainText('引擎多了参数「止损」')
  await expect(accept).not.toBeChecked()
  await expect(start).toBeDisabled()
})

for (const [name, frame, message] of [
  ['missing', catalog(VERSION, PROPERTIES, 'other'), /清单里没有 crypto_tsmom。更新 k-atana/],
  [
    'unknown-param',
    catalog('2.0.0', { ...PROPERTIES, lookback: { ...PROPERTIES.lookback, minimum: 5 } }),
    /引擎里的策略（版本 2\.0\.0）不认回测用的参数，没有启动。回看天数（天）填 1，不能小于 5/,
  ],
] as const)
  test(`backtest-start：对不上的不启动，写原因和下一步（${name}）`, async ({ page, engine, rig: _rig }) => {
    test.setTimeout(150_000)
    engine.catalog = frame
    await startFromBacktest(page)
    const dialog = dialogOf(page)
    await expect(dialog.getByRole('alert')).toHaveText(message)
    await expect(dialog.getByRole('button', { name: '启动', exact: true })).toBeDisabled()
    await shot(page, name)
    expect(engine.instances).toEqual([])
  })

test.describe('引擎没起', () => {
  test.use({ engineUrl: 'ws://127.0.0.1:1' })
  test('backtest-start：引擎没在运行，写明还没启动、去哪里看怎么启动', async ({ page, rig: _rig }) => {
    test.setTimeout(150_000)
    await startFromBacktest(page)
    const waiting = page.getByRole('status').filter({ hasText: '还没启动 crypto_tsmom' })
    await expect(waiting).toContainText('引擎没在运行。让引擎跑起来，启动窗口会自动打开', { timeout: 20_000 })
    await expect(waiting.getByRole('link', { name: '怎么启动' })).toBeVisible()
    await expect(dialogOf(page)).toHaveCount(0)
    await shot(page, 'engine-off')
  })
})

test.describe('引擎没回音', () => {
  // 一帧都不推：测试里再停就晚了，先推出去的那帧几秒内还算连着
  test.use({ engineRunning: false })
  test('backtest-start：引擎断了、交易锁着都先等，好了自动打开启动窗口', async ({ page, engine, rig: _rig }) => {
    test.setTimeout(150_000)
    await startFromBacktest(page)
    const waiting = page.getByRole('status').filter({ hasText: '还没启动 crypto_tsmom' })
    await expect(waiting).toContainText('让引擎跑起来，启动窗口会自动打开')
    await expect(waiting.getByRole('link', { name: '怎么启动' })).toBeVisible()
    await page.getByRole('button', { name: '交易锁' }).click()
    engine.running = true
    await expect(waiting).toContainText('交易已锁定。解开交易锁后会自动打开启动窗口')
    await shot(page, 'locked')
    await page.getByRole('button', { name: '交易锁' }).click()
    await expect(dialogOf(page)).toContainText(`时间序列动量 · ${VERSION}`)
  })
})

test('backtest-start：手动启动时，在品种和参数框按回车不启动', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page
    .getByRole('region', { name: /^运行中心/ })
    .getByRole('button', { name: '启动策略', exact: true })
    .click()
  await dialog.getByRole('button', { name: `时间序列动量 · ${VERSION}` }).click()
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  for (const name of ['品种', '实例名', '本金（USDT）', '最大仓位（金额）']) {
    const box = dialog.getByLabel(name, { exact: true })
    await box.click()
    await box.press('End')
    await box.press('Enter')
    await expect(start).toBeEnabled()
  }
  // 填额度的地方就写明回撤线靠什么管用，不等启动以后才在实例行里看到。
  await expect(dialog.getByRole('group', { name: /^额度/ })).toContainText('回撤线需要界面服务开着才生效')
  await shot(page, 'enter-does-not-start')
  // 回车若已发出去，点「启动」会撞上同名实例；只许有这一次。
  await setDrawdown(page)
  await start.click()
  await expect(dialog).toHaveCount(0)
  expect(engine.commands.filter((item) => (item as { type: string }).type === 'instance.create')).toHaveLength(1)
})

test('backtest-start：弹窗里的下拉列表看得见、点得到，Esc 只收列表；确认框默认停在取消上', async ({
  page,
  engine,
  rig: _rig,
}) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const sides = dialog.getByRole('combobox', { name: /^方向/ })
  await sides.scrollIntoViewIfNeeded()
  const anchor = (await sides.boundingBox())!
  await sides.click()
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  // 每一项的中心点上就是它自己：没被弹窗盖住、没被裁掉。列表开着时 Radix 把 body 设成不收指针，盖在上面的弹窗会测不到，先放开再测。
  for (const option of await list.getByRole('option').all())
    expect(
      await option.evaluate((node) => {
        const before = document.body.style.pointerEvents
        document.body.style.pointerEvents = 'auto'
        const box = node.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        document.body.style.pointerEvents = before
        return hit !== null && node.contains(hit)
      }),
    ).toBe(true)
  // 贴着触发器：左边对齐，在它上面或下面不远
  const box = (await list.boundingBox())!
  expect(Math.abs(box.x - anchor.x)).toBeLessThan(4)
  expect(Math.min(Math.abs(box.y - anchor.y - anchor.height), Math.abs(anchor.y - box.y - box.height))).toBeLessThan(16)
  await shot(page, 'select-in-dialog')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(dialog).toBeVisible()
  for (const [option, code] of [
    ['只做多', 'long'],
    ['多空都做', 'both'],
  ] as const) {
    await sides.click()
    await list.getByRole('option', { name: option }).click()
    await expect(sides).toContainText(option)
    await expect(dialog, code).toBeVisible()
  }
  await setDrawdown(page)
  await dialog.getByRole('button', { name: '启动', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(engine.instances).toHaveLength(1)
  const center = page.getByRole('region', { name: /^运行中心/ })
  await center.getByRole('button', { name: /^停止 Trend-/ }).click()
  const confirm = page.getByRole('dialog', { name: '停止实例' })
  await expect(confirm.getByRole('button', { name: '取消', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(confirm).toHaveCount(0)
  expect(engine.instances).toMatchObject([{ state: 'running' }])
})

test('backtest-start：引擎不认识预估（没有限额）就不让启动，写明先升级', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  engine.limits = 'old'
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  await expect(dialog.getByRole('alert')).toHaveText('引擎版本太旧，不支持限额，请先升级')
  await setDrawdown(page)
  await expect(dialog.getByRole('button', { name: '启动', exact: true })).toBeDisabled()
  expect(engine.instances).toEqual([])
})

const creates = (engine: FakeEngine) =>
  engine.commands.filter((item) => (item as { type: string }).type === 'instance.create')

test('backtest-start：改了上限、新预估没回来之前不能启动', async ({ page, engine, rig: _rig }) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await setDrawdown(page)
  await expect(start).toBeEnabled()
  // 压着新预估不答
  engine.ack = { mode: 'silent' }
  await dialog.getByLabel('单笔名义上限', { exact: true }).fill('100')
  await expect(dialog.getByRole('group', { name: /正在重新预估…$/ })).toBeVisible()
  await expect(start).toBeDisabled()
  await shot(page, 'estimate-pending')
  await expect
    .poll(() => engine.commands.at(-1))
    .toMatchObject({ type: 'preview', max_notional: '100', max_position_notional: '2000' })
  expect(creates(engine)).toEqual([])
  // 引擎又能答了，换一个数：新预估回来才能启动
  engine.ack = { mode: 'ok' }
  await dialog.getByLabel('单笔名义上限', { exact: true }).fill('150')
  await expect(dialog.getByText('超过单笔名义上限')).toBeVisible()
  await expect(start).toBeEnabled()
})

test('backtest-start：额度档案坏了，回撤线存不下就不启动，写明怎么办', async ({ page, engine, rig }) => {
  test.setTimeout(150_000)
  await rig.restart(() => writeFile(join(rig.dataDir, 'engine-budgets.json'), '{ broken'))
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  await setDrawdown(page)
  await dialog.getByRole('button', { name: '启动', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('限额和回撤线存不下，策略没有启动')
  await shot(page, 'budget-unavailable')
  expect(creates(engine)).toEqual([])
})

test('backtest-start：启动后回撤线才没存上，实例暂停，表单留着写明状态和下一步', async ({ page, engine, rig }) => {
  test.setTimeout(150_000)
  await startFromBacktest(page)
  const dialog = dialogOf(page)
  await setDrawdown(page)
  const start = dialog.getByRole('button', { name: '启动', exact: true })
  await expect(start).toBeEnabled()
  engine.ack = { mode: 'silent' }
  await start.click()
  await expect.poll(() => creates(engine).length).toBe(1)
  // 指令发出去以后存档的位置被一个目录占住
  const path = join(rig.dataDir, 'engine-budgets.json')
  await rm(path, { force: true })
  await mkdir(path)
  const command = creates(engine)[0] as { id: string; max_notional: string; max_position_notional: string }
  const id = `Trend-${command.id}`
  engine.instances = [
    {
      id,
      catalog_id: 'crypto_tsmom',
      catalog_version: VERSION,
      account: 'OKX-001',
      symbols: ['BTC-USDT-SWAP.OKX'],
      params: {},
      state: 'running',
      own_limits: { max_notional: command.max_notional, max_position_notional: command.max_position_notional },
    },
  ]
  engine.ack = { mode: 'ok' }
  engine.send({ v: 2, type: 'ack', cmd: 'instance.create', id: command.id, ok: true, instance: id })
  const alert = dialog.getByRole('alert')
  await expect(alert).toContainText(`${id} 已经挂上，现在已暂停：回撤线没设上。先修好额度档案`)
  await expect(alert).toContainText('再恢复')
  await alert.scrollIntoViewIfNeeded()
  await shot(page, 'budget-not-saved')
  expect(engine.instances).toMatchObject([{ id, state: 'paused' }])
})
