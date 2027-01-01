// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, chartBar, expect, openAndConnect, test } from './app'
import { FIXED_TIME } from '../support'
import { simCnSnapshotRows } from '../../packages/market/src/sim/index.ts'

// J02 自选与看图（docs/product/journeys.md）：参考 TradingView 自选。从全新浏览器起，经首屏连上模拟行情，
// 搜一个品种加进自选，点自选里的一行让图表换过去，换周期、换图型，再叠一个对比品种。
// 断言的都是用户看到的：自选里的行、各面板标题里的品种、工具条上的字、图上的像素、图例里的行。

/** 图表主画布的指纹：画面变了它就变。 */
const plot = (page: Page) =>
  chart(page).evaluate((panel) => {
    const el = panel.querySelector('.kc-live-chart canvas') as HTMLCanvasElement
    const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data
    let hash = 0
    for (let at = 0; at < data.length; at += 16)
      hash = (hash * 31 + data[at] + data[at + 1] * 7 + data[at + 2] * 13) | 0
    return hash
  })

test('J02 品种详情六个区间只读', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const performance = page.getByRole('region', { name: '品种区间涨跌' })
  await expect(performance).toBeVisible()
  await expect(performance.locator('button, a, [role="button"], [tabindex]')).toHaveCount(0)
  await expect(performance.getByRole('listitem')).toHaveCount(6)
  await performance.getByRole('listitem').first().click()
  await expect(performance.getByRole('listitem').first()).not.toBeFocused()
})

test('J02 十字线在历史与最新行情之间来回时图例继续更新', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const readouts = panel.locator('.kc-legend-row.is-symbol .kc-legend-kv.is-value')
  const plotArea = panel.locator('.kc-chart-plot')
  const latest = panel.locator('.kc-legend-row.is-symbol .k-roll')
  await expect(latest).not.toHaveCount(0)
  const values = await readouts.allTextContents()
  for (const fraction of [0.5, 0.3]) {
    const box = (await plotArea.boundingBox())!
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2)
    await expect(readouts).not.toHaveCount(0)
    await expect(readouts).not.toHaveText(values)
    await chartBar(page)
      .getByRole('button', { name: /^品种：/ })
      .hover()
    await expect(readouts).toHaveText(values)
    await expect(latest).not.toHaveCount(0)
  }
})

test('J02 在图上打字：数字换周期，字母搜品种，回车才生效，Esc 取消', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = chart(page)
  const plotArea = panel.locator('.kc-chart-plot')
  await plotArea.click()
  const interval = page.getByRole('dialog', { name: '改周期' })

  // 快打两个数字：两位都进框（焦点不能落在关闭钮上，第二个键被吞），回车前周期不变。
  await page.keyboard.type('15')
  await expect(interval.getByRole('textbox', { name: '周期' })).toHaveValue('15')
  await expect(interval).toContainText('回车切到 15 分钟')
  await expect(chartBar(page).getByRole('button', { name: '时间框架：15m' })).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(interval).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: '时间框架：15m' })).toBeVisible()

  // Esc 取消：周期不动。
  await plotArea.click()
  await page.keyboard.type('7')
  await expect(interval.getByRole('textbox', { name: '周期' })).toHaveValue('7')
  await page.keyboard.press('Escape')
  await expect(interval).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: '时间框架：15m' })).toBeVisible()

  // 字母：整串进搜索框，鼠标停在原地不抢选中行，回车开的是第一行。
  await plotArea.click()
  await page.keyboard.type('SIM3')
  const search = page.getByRole('dialog', { name: '品种搜索' })
  await expect(search.getByRole('textbox', { name: '搜索品种' })).toHaveValue('SIM3')
  const first = search.getByRole('grid', { name: '资产' }).getByRole('row').first()
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(search).toHaveCount(0)
  await expect(chartBar(page).getByRole('button', { name: /^品种：SIM3/ })).toBeVisible()
})

test('J02 自选双行与按需筛选', async ({ page, lane: _lane }) => {
  await openAndConnect(page)
  const panel = page.getByRole('region', { name: /^自选/ })
  const row = panel.getByRole('row').filter({ hasText: 'SIM2USDT' }).first()
  await expect(row).toBeVisible()
  await expect(panel.getByRole('columnheader')).toHaveText([/品种/, /视图排序|品种/])
  await expect(panel.getByRole('searchbox')).toHaveCount(0)
  await expect(row.getByRole('gridcell')).toHaveCount(4)
  const cells = await row
    .getByRole('gridcell')
    .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
  expect(cells[1].bottom).toBeLessThanOrEqual(cells[2].top)
  expect(cells[2].right).toBeLessThan(cells[3].left)
  await expect(row.locator('small')).toBeVisible()
  await panel.getByRole('columnheader').last().getByRole('button').click()
  await expect(page.getByRole('menuitem', { name: '最新价', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: '涨跌', exact: true }).click()
  await expect(panel.getByRole('columnheader').last()).toContainText('涨跌')
  const toggle = panel.getByRole('button', { name: '筛选自选', exact: true })
  await toggle.click()
  await panel.getByRole('searchbox').fill('NOT-IN-WATCHLIST')
  await expect(row).toHaveCount(0)
  await toggle.click()
  await expect(row).toBeVisible()
  await panel.getByRole('button', { name: '添加品种', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '加入自选' })).toBeVisible()
})

test('J02 自选与看图', async ({ page, lane: _lane }) => {
  // 九步的长流程，默认 30 秒不够（第 6 到 9 步加进来后实测约 40 秒），给三倍余量；数值没有别的依据。
  test.setTimeout(90_000)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const rows = watchlist.getByRole('row')
  const added = rows.filter({ hasText: '920999' })

  await test.step('1. 连上模拟行情', async () => {
    await openAndConnect(page)
    // 默认工作区里自选就在右上（#1452），不用点页签。
    await expect(rows.filter({ hasText: 'SIM2USDT' })).toBeVisible()
  })

  await test.step('2. 图表搜索选过加密货币，加入自选仍从全部品种里找北交所股票', async () => {
    await chartBar(page)
      .getByRole('button', { name: /^品种：/ })
      .click()
    const search = page.getByRole('dialog', { name: '品种搜索' })
    const crypto = search
      .getByRole('navigation', { name: '分类' })
      .getByRole('button', { name: '加密货币', exact: true })
    await crypto.click()
    await expect(crypto).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
    await expect(added).toHaveCount(0)
    // 窄栏也应在工具栏直接显示「添加品种」。
    await watchlist.getByRole('button', { name: '添加品种' }).click()
    const add = page.getByRole('dialog', { name: '加入自选' })
    const all = add.getByRole('navigation', { name: '分类' }).getByRole('button', { name: '全部', exact: true })
    await expect(all).toHaveAttribute('aria-pressed', 'true')
    const input = add.getByRole('textbox', { name: '搜索品种' })
    await input.fill('920999')
    const found = add.getByRole('row', { name: /920999/ })
    await expect(found).toBeVisible()
    await input.press('Enter')
    await expect(found).toContainText('已在列表里')
    await page.keyboard.press('Escape')
    await expect(add).toHaveCount(0)
    await expect(added).toBeVisible()
  })

  await test.step('3. 点刚加入的股票联动图表，再从自选切回永续合约', async () => {
    await added.click()
    await expect(chartBar(page).getByRole('button', { name: '品种：920999.BJSE' })).toBeVisible()
    await rows.filter({ hasText: 'SIM2USDT' }).click()
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM2USDT-PERP.SIM' })).toBeVisible()
    // 同一个品种在自选、图表（工具条与图例）、市场深度、品种详情里是同一个名字：永续都带 .P（#1645）。
    const name = 'SIM2USDT.P'
    await expect(rows.filter({ hasText: 'SIM2USDT' }).locator('.kc-wl-pair-text')).toHaveText(name)
    await expect(chartBar(page).locator('.kc-symbol-block-code')).toContainText(name)
    await expect(chart(page).locator('.kc-legend-row.is-symbol b').first()).toHaveText(name)
    // 联动组里品种框只在图表（主面板）上画一次（#2357）：市场深度只留联动色点，悬停色点看品种。
    const depth = page.getByRole('region', { name: /^市场深度/ })
    await expect(depth.locator('.kc-symbol-block')).toHaveCount(0)
    await expect(depth.getByRole('button', { name: `联动组 A · ${name}` })).toBeVisible()
    await expect(page.getByRole('region', { name: /^品种详情/ }).locator('.k-syminfo-symbol')).toHaveText(name)
    // 悬停说明点明 .P 是永续合约；自选提供排序菜单。
    await expect(chart(page).locator('.kc-legend-row.is-symbol b').first()).toHaveAttribute('title', /永续合约.*模拟/)
    await expect(watchlist.getByRole('columnheader').last().getByRole('button')).toBeVisible()
  })

  await test.step('4. 换周期、换图型，图上看得到变化', async () => {
    const before = await plot(page)
    await chartBar(page).getByRole('button', { name: '1h', exact: true }).click()
    await expect(chartBar(page).getByRole('button', { name: '时间框架：1h' })).toBeVisible()
    await expect.poll(() => plot(page)).not.toBe(before)
    const candles = await plot(page)
    await chartBar(page).getByRole('button', { name: '图表类型：蜡烛' }).click()
    await page.getByRole('menuitemcheckbox', { name: '线 Shift+L' }).click()
    await expect(chartBar(page).getByRole('button', { name: /^图表类型：线/ })).toBeVisible()
    await expect.poll(() => plot(page)).not.toBe(candles)
  })

  await test.step('5. 叠一个对比品种，图例里看得到它', async () => {
    await chartBar(page).getByRole('button', { name: '覆盖层' }).click()
    await page.getByRole('menuitem', { name: /^叠加品种/ }).click()
    await page.keyboard.type('SIM3')
    await page.getByRole('dialog').getByRole('row', { name: /SIM3/ }).first().click()
    await expect(chart(page).locator('.kc-legend-row.is-compare')).toContainText('SIM3')
  })

  // A 股化（#2168）：测试车道里的模拟 A 股是 605990（沪主板）、004998（深主板）、309790（创业板）、689990（科创板）、920999（北交所）。
  await test.step('6. 粘贴 5 个代码（1 个无效）：预览 4 有效 1 无效，确认后自选多 4 行', async () => {
    // 默认列表是成交额前 8 名（main-instruments.ts），模拟成交额随时间变，这几只在不在里面不一定：在的先移除，再导入。
    // A 股的行跟着 A 股目录晚到：先等第一只 A 股（行里写着沪深北的交易所）出来，再逐个看在不在。
    await expect(rows.filter({ hasText: /上交所|深交所|北交所/ }).first()).toBeVisible()
    for (const code of ['605990', '004998', '309790', '689990']) {
      if ((await rows.filter({ hasText: code }).count()) === 0) continue
      await rows.filter({ hasText: code }).click()
      await page.keyboard.press('Delete')
      await expect(rows.filter({ hasText: code })).toHaveCount(0)
    }
    const before = await rows.count()
    await watchlist.getByRole('button', { name: /^列表/ }).click()
    await page.getByRole('menuitem', { name: '导入 A 股自选…' }).click()
    const dialog = page.getByRole('dialog', { name: '导入自选' })
    await dialog.getByRole('textbox', { name: '要导入的代码' }).fill('605990 004998 309790 689990 123456')
    await expect(dialog.getByTestId('import-summary')).toContainText('4 个有效，1 个无效')
    await expect(dialog.getByRole('listitem').filter({ hasText: '123456' })).toContainText('代码段不认识')
    await dialog.getByRole('button', { name: /^加入「/ }).click()
    await expect(dialog).toBeHidden()
    await expect(rows).toHaveCount(before + 4)
    await expect(rows.filter({ hasText: '605990' })).toBeVisible()
  })

  await test.step('7. 列设置里勾换手与量比，值与快照一致；板块 chip 选创业板只剩创业板；换手筛选提示隐藏几只', async () => {
    await watchlist.getByRole('button', { name: '设置' }).click()
    await page.getByRole('tab', { name: '列' }).click()
    for (const name of ['换手', '量比', '距涨停', '加入日'])
      await page.getByRole('checkbox', { name: `${name}显示` }).check()
    await page.keyboard.press('Escape')
    const sim = rows.filter({ hasText: '605990' })
    // 量比与模拟快照逐位一致（#2689 起模拟量比按品种与交易日给固定值，不再全是 1.00）；换手率按品种的种子算，是个带两位小数的百分数
    const ratio = simCnSnapshotRows(FIXED_TIME).find((row) => row.symbol === '605990.XSHG')?.volumeRatio
    expect(typeof ratio).toBe('number')
    await expect(sim).toContainText((ratio as number).toFixed(2))
    await expect(sim).toContainText(/\d+\.\d{2}%/)
    // 列全开：每行里相邻两格的矩形不相交；横向滚到最右，品种格的 left 不变且还看得见；滚到底最后一行不被汇总行盖住
    const body = watchlist.locator('.kc-wl-body')
    const geometry = await body.evaluate((el) => {
      const rect = (node: Element) => node.getBoundingClientRect()
      const overlaps: string[] = []
      for (const row of el.querySelectorAll('.kc-wl-head, .kc-wl-row')) {
        const cells = [...row.children].map(rect)
        cells.forEach((cell, i) => {
          const next = cells[i + 1]
          if (next && cell.right > next.left + 0.5) overlaps.push(`${row.className}#${i}`)
        })
      }
      return { overlaps, scrollable: el.scrollWidth > el.clientWidth }
    })
    expect(geometry.overlaps).toEqual([])
    expect(geometry.scrollable).toBe(true)
    await body.evaluate((el) => {
      el.scrollTop = 0
    })
    const symbolCell = watchlist.locator('.kc-wl-row').first().locator(':scope > :first-child')
    const leftBefore = (await symbolCell.boundingBox())!.x
    await body.evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    await expect.poll(() => body.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
    const after = await symbolCell.boundingBox()
    expect(after!.x).toBeCloseTo(leftBefore, 0)
    await expect(symbolCell).toBeVisible()
    await expect
      .poll(() =>
        symbolCell.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const hit = document.elementFromPoint(r.left + 6, r.top + r.height / 2)
          return hit?.closest('.kc-wl-row') === el.parentElement
        }),
      )
      .toBe(true)
    await body.evaluate((el) => {
      el.scrollTop = 0
    })
    const top = await body.evaluate((el) => ({
      head: el.querySelector('.kc-wl-head')!.getBoundingClientRect().bottom,
      first: el.querySelector('.kc-wl-row')!.getBoundingClientRect().top,
    }))
    expect(top.first).toBeGreaterThanOrEqual(top.head - 0.5)
    await body.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      el.scrollLeft = 0
    })
    const bottom = await body.evaluate((el) => {
      const rows = el.querySelectorAll('.kc-wl-row')
      return {
        last: rows[rows.length - 1].getBoundingClientRect().bottom,
        sum: el.querySelector('.kc-wl-sum')!.getBoundingClientRect().top,
      }
    })
    expect(bottom.last).toBeLessThanOrEqual(bottom.sum + 0.5)
    // 板块筛选与数值筛选在工具条放不下时先收进「更多工具」（spec.tsx 的 BOARD_TOOLS_FOLD）：在工具条上就点它，收起来了就走菜单里的「板块」。
    await expect(async () => {
      const chip = watchlist.getByRole('button', { name: /^筛选：全部板块/ })
      if (await chip.isVisible()) return await chip.click({ timeout: 2_000 })
      const menu = page.getByRole('menu', { name: '更多工具' })
      if (!(await menu.isVisible())) await watchlist.getByRole('button', { name: '更多工具' }).click({ timeout: 2_000 })
      await menu.getByRole('menuitem', { name: /^板块/ }).hover({ timeout: 2_000 })
    }).toPass({ timeout: 15_000 })
    await page.getByRole('menuitemcheckbox', { name: '创业板' }).click()
    // 勾选不关菜单；收进「更多工具」时菜单会盖住下面的「清除筛选」，先关掉。
    await expect(async () => {
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 1_000 })
    }).toPass({ timeout: 10_000 })
    await expect(rows.filter({ hasText: '309790' })).toBeVisible()
    await expect(rows.filter({ hasText: '605990' })).toHaveCount(0)
    await expect(watchlist.getByRole('status').filter({ hasText: /筛选隐藏了 \d+ 只/ })).toBeVisible()
    await watchlist.getByRole('button', { name: '清除筛选' }).click()
    await expect(rows.filter({ hasText: '605990' })).toBeVisible()
  })

  await test.step('8. 换手大于 5% 的才留下，写出隐藏了几只；点一行，详情里五档与财务块都在', async () => {
    const total = await rows.count()
    // 数值筛选在窄格子里收进「更多工具」，放得下时直接在工具条上（#2551 去掉格子外框后这一格宽了几像素，现在放得下）：两条路都认。
    // 行情一推自选就重画，菜单项可能在点下去的那一刻被换掉（element was detached）：点不中就重开菜单再点。
    const dialog = page.getByRole('dialog', { name: '数值筛选' })
    await expect(async () => {
      const direct = watchlist.getByRole('button', { name: '数值筛选' })
      if (await direct.isVisible()) {
        await direct.click({ timeout: 2_000 })
      } else {
        const menu = page.getByRole('menu', { name: '更多工具' })
        if (!(await menu.isVisible()))
          await watchlist.getByRole('button', { name: '更多工具' }).click({ timeout: 2_000 })
        await menu.getByRole('menuitem', { name: '数值筛选…' }).click({ timeout: 2_000 })
      }
      await expect(dialog).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 15_000 })
    await dialog.getByRole('textbox', { name: '换手下限' }).fill('5')
    await dialog.getByRole('button', { name: '应用' }).click()
    // 模拟快照的换手率是按品种种子算的固定值，只有 A 股有；加密品种没有这一列的数，筛选开着时不显示。
    // 提示里的只数要等于少掉的行数
    await expect.poll(() => rows.count()).toBeLessThan(total)
    const left = await rows.count()
    await expect(watchlist.getByRole('status').filter({ hasText: `筛选隐藏了 ${total - left} 只` })).toBeVisible()
    await watchlist.getByRole('button', { name: '清除筛选' }).click()

    await rows.filter({ hasText: '605990' }).click()
    const details = page.getByRole('region', { name: /^品种详情/ })
    await expect(details.getByTestId('sd-depth')).toHaveAttribute('data-state', 'ready')
    await expect(details.getByTestId('sd-depth').getByRole('row')).toHaveCount(10)
    // 财务块接上了模拟源的财务数据集（#2756）：写出按公告日对齐，不再是「未接数据源」
    await expect(details.getByTestId('sd-financials')).toContainText('按公告日对齐')
    await expect(details.getByTestId('sd-financials')).not.toContainText('未接数据源')
    // 没有数据源的块不占版面（#2357 实现决定 3）：没有「未实装」行。这套环境没起新闻服务，新闻一定收进底部那行灰字；
    // 有新闻源时照常画新闻一节，归 symbol-details-model.test.ts 管。
    await expect(details.getByText('未实装')).toHaveCount(0)
    await expect(details.getByTestId('sd-news')).toHaveCount(0)
    await expect(details.getByTestId('no-source-connectable').filter({ hasText: '新闻：还没有数据源' })).toBeVisible()
    // 灰字行尾的「去连接」真点一下：打开连接管理（#2357 实现决定 3，#2365 审查）。
    await details.getByTestId('no-source-line').getByRole('button', { name: '去连接' }).click()
    const connections = page.getByRole('dialog', { name: '连接', exact: true })
    await expect(connections).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(connections).toBeHidden()
    await expect(details.getByTestId('sd-stats')).toContainText('总市值')
  })

  await test.step('9. 搜索窗里换列表勾选：新建「盯盘」，在它的搜索窗里把 004997 加进「自选」，「盯盘」不变', async () => {
    // 默认自选（成交额前 8 名）可能已经有 004997：先移除，回车才是「加进」而不是「去掉」。
    if ((await rows.filter({ hasText: '004997' }).count()) > 0) {
      await rows.filter({ hasText: '004997' }).click()
      await page.keyboard.press('Delete')
      await expect(rows.filter({ hasText: '004997' })).toHaveCount(0)
    }
    await watchlist.getByRole('button', { name: /^列表/ }).click()
    await page.getByRole('menuitem', { name: '管理列表…' }).click()
    const lists = page.getByRole('dialog', { name: '自选列表' })
    await lists.getByRole('textbox', { name: '新列表的名字' }).fill('盯盘')
    await lists.getByRole('button', { name: '新建列表' }).click()
    await lists.getByRole('button', { name: '完成' }).click()
    await expect(watchlist.getByRole('button', { name: '列表：盯盘' })).toBeVisible()
    await watchlist.getByRole('button', { name: '添加品种', exact: true }).click()
    const search = page.getByRole('dialog', { name: '加入自选' })
    await search.getByRole('combobox', { name: '加入到哪个列表' }).click()
    await page.getByRole('option', { name: '自选' }).click()
    await expect(search.getByRole('combobox', { name: '加入到哪个列表' })).toContainText('自选')
    const box = search.getByRole('textbox', { name: '搜索品种' })
    await box.fill('004997')
    const found = search.getByRole('row', { name: /004997/ })
    await expect(found).toBeVisible()
    await box.press('Enter')
    await expect(found).toContainText('已在列表里')
    await page.keyboard.press('Escape')
    // 当前列表还是「盯盘」，004997 加进了「自选」
    await expect(rows.filter({ hasText: '004997' })).toHaveCount(0)
    await watchlist.getByRole('button', { name: '列表：盯盘' }).click()
    await page.getByRole('menuitemcheckbox', { name: /^自选/ }).click()
    await expect(rows.filter({ hasText: '004997' })).toBeVisible()
  })

  await test.step('10. 图表聚焦时逐键敲 A 股简称的拼音首字母，回车换过去（#2235）', async () => {
    // 车道里的模拟沪主板（605990.XSHG，简称「模拟沪主板」）：mnhzb 是它的首字母；深主板、创业板等别的模拟品种首字母不同。
    await chart(page)
      .locator('.kc-chart-plot')
      .click({ position: { x: 200, y: 200 } })
    await page.keyboard.press('m')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const query = dialog.getByRole('textbox', { name: '搜索品种' })
    await expect(query).toHaveValue(/^m$/i)
    for (const letter of 'nhzb') await page.keyboard.press(letter)
    await expect(query).toHaveValue(/^mnhzb$/i)
    await expect(dialog.getByRole('row').first()).toContainText('605990')
    await page.keyboard.press('Enter')
    await expect(chartBar(page).getByRole('button', { name: '品种：605990.XSHG' })).toBeVisible()
  })
})

test('J02 自选里正开在图上的那一行，左边的条跟着联动组的颜色走（#1647）', async ({ page, lane: _lane }) => {
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const opened = watchlist.getByRole('row').filter({ hasText: 'SIM2USDT' })

  // 一个 CSS 变量解出来的颜色：用一个临时元素让浏览器自己算，跟 box-shadow 里读出的写法一致（rgb(...)）。
  const token = (name: string) =>
    page.evaluate((variable) => {
      const probe = document.createElement('span')
      probe.style.color = `var(${variable})`
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, name)
  // 那一行算出来的 box-shadow：条的颜色，加上宽度与位置（左边内缩 2px，不变）。
  const bar = () => opened.evaluate((row) => getComputedStyle(row).boxShadow)
  const barColor = async () => (await bar()).match(/^rgba?\([^)]*\)/)?.[0]

  await test.step('1. 点开自选里的 SIM2USDT：这一行亮条，位置是左边内缩 2px；自选在组 A，条是 A 组的颜色', async () => {
    await openAndConnect(page)
    await opened.click()
    await expect(chartBar(page).getByRole('button', { name: '品种：SIM2USDT-PERP.SIM' })).toBeVisible()
    await expect(opened).toHaveClass(/is-opened/)
    await expect(watchlist.getByRole('button', { name: '联动组 A' })).toBeVisible()
    await expect.poll(barColor).toBe(await token('--link-a'))
    expect(await bar()).toMatch(/ 2px 0px 0px 0px inset$/)
  })

  await test.step('2. 自选换到组 B：条变成 B 组的颜色，宽度与位置不变', async () => {
    await watchlist.getByRole('button', { name: '联动组 A' }).click()
    await page.getByRole('menuitemcheckbox', { name: '联动组 B' }).click()
    // 组名会先更新，菜单退场后才还焦点。在旧菜单还没卸载时再次触发会把新菜单关掉。
    await expect(page.getByRole('menuitemcheckbox', { name: '联动组 B', includeHidden: true })).toHaveCount(0)
    await expect(watchlist.getByRole('button', { name: '联动组 B' })).toBeVisible()
    await expect(opened).toHaveClass(/is-opened/)
    await expect.poll(barColor).toBe(await token('--link-b'))
    expect(await bar()).toMatch(/ 2px 0px 0px 0px inset$/)
  })

  await test.step('3. 自选不联动：条是 ink-200', async () => {
    await watchlist.getByRole('button', { name: '联动组 B' }).click()
    await page.getByRole('menuitemcheckbox', { name: '不联动' }).click()
    await expect(watchlist.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
    await expect(opened).toHaveClass(/is-opened/)
    await expect.poll(barColor).toBe(await token('--ink-200'))
    expect(await bar()).toMatch(/ 2px 0px 0px 0px inset$/)
  })
})

test('J02 F10 看当前品种的资料；「.」快捷菜单、工作区管理开着时不办（#2289 审查）', async ({ page, lane: _lane }) => {
  const details = page.getByRole('region', { name: /^品种详情/ })
  // 从页面主体发 F10，不经焦点：真按 F10 时焦点在菜单或对话框里，监听里的 closest 已经挡住；
  // 这里证明挡住它的是「快捷菜单、管理窗口开着」这件事本身（跟键盘精灵那一支同一套条件）。
  const f10FromBody = () =>
    page.evaluate(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F10', code: 'F10', bubbles: true, cancelable: true }),
      )
      // 等两帧：状态是同步改的，界面在下一帧画出来，之后再断言「没变」才算数。
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })

  await test.step('1. 连上模拟行情，品种详情退出联动组：F10 办了，它会被接回图表的组 A', async () => {
    await openAndConnect(page)
    await details.getByRole('button', { name: '联动组 A' }).click()
    await page.getByRole('menuitemcheckbox', { name: '不联动' }).click()
    await expect(page.getByRole('menuitemcheckbox', { name: '不联动', includeHidden: true })).toHaveCount(0)
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
    // 点品种详情时焦点格子换成了它；F10 从焦点格子取品种，焦点要回到图表那一格。
    await chart(page)
      .locator('.kc-chart-plot')
      .click({ position: { x: 200, y: 200 } })
  })

  await test.step('2. 「.」快捷菜单开着时 F10 不办', async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('.')
    const menu = page.getByRole('menu', { name: '工作区快捷菜单' })
    await expect(menu).toBeVisible()
    await f10FromBody()
    await expect(menu).toBeVisible()
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
  })

  await test.step('3. 工作区管理开着时 F10 不办', async () => {
    await page.getByRole('menuitem', { name: '工作区管理…' }).click()
    const manager = page.getByRole('dialog')
    await expect(manager).toBeVisible()
    await expect(page.getByRole('menuitem', { name: '工作区管理…', includeHidden: true })).toHaveCount(0)
    await f10FromBody()
    await expect(manager).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(manager).toBeHidden()
    await expect(details.getByRole('button', { name: '联动组：不联动' })).toBeVisible()
  })

  await test.step('4. 都关上以后 F10 办了：品种详情接回图表的联动组', async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('F10')
    await expect(details.getByRole('button', { name: '联动组 A' })).toBeVisible()
  })
})

test('J02 自选不显示行内笔记，右键仍可读写', async ({ page, lane: _lane }) => {
  // symbol-notes.ts 的 MAX_NOTES 是 500，给界面留最后一个位置。
  await page.addInitScript(() => {
    const symbolNotes = Object.fromEntries(Array.from({ length: 499 }, (_, i) => [`old${i}`, '旧笔记']))
    localStorage.setItem('katana.console.prefs.v1', JSON.stringify({ symbolNotes }))
  })
  await openAndConnect(page)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const row = (symbol: string) => watchlist.getByRole('row').filter({ hasText: symbol })
  const saveFromMenu = async (symbol: string, text: string) => {
    await row(symbol).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '笔记…' }).click()
    const dialog = page.getByRole('dialog', { name: /^笔记 ·/ })
    await dialog.getByRole('textbox', { name: '笔记内容' }).fill(text)
    await dialog.getByRole('button', { name: '存', exact: true }).click()
    await expect(dialog).toBeHidden()
  }
  await saveFromMenu('SIM1USDT', '占位')
  const saved = row('SIM1USDT')
  await saved.hover()
  await expect(watchlist.locator('[data-slot="symbol-note-trigger"]')).toHaveCount(0)
  await saved.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '笔记…' }).click()
  await expect(page.getByRole('textbox', { name: '笔记内容' })).toHaveValue('占位')
  await page.keyboard.press('Escape')
  await saveFromMenu('SIM1USDT', '')
  await saveFromMenu('SIM2USDT', '右键更新')
  await expect(watchlist.locator('[data-slot="symbol-note-trigger"]')).toHaveCount(0)
})

test('J02 品种详情的上一只 / 下一只跟自选当前的排序走（#2720，TSP W16）', async ({ page, lane: _lane }) => {
  test.setTimeout(90_000)
  const watchlist = page.getByRole('region', { name: /^自选/ })
  const details = page.getByRole('region', { name: /^品种详情/ })
  const code = details.locator('.k-syminfo-symbol')
  const nav = details.getByRole('navigation', { name: /里切换品种$/ })
  /** 自选此刻从上到下显示的品种名（跟详情品种头上的名字同一种写法）。 */
  const shown = () => watchlist.locator('.kc-wl-pair-text').allTextContents()

  await test.step('1. 连上模拟行情，点自选的第一行：详情是它，没有翻页栏', async () => {
    await openAndConnect(page)
    await expect(watchlist.locator('.kc-wl-pair-text').nth(2)).toBeVisible()
    const order = await shown()
    await watchlist.getByRole('row').filter({ hasText: order[0] }).first().click()
    await expect(code).toHaveText(order[0])
    await expect(nav).toHaveCount(0)
    await expect(details.locator('[data-slot="symbol-info-price"]')).toHaveText(/\d/)
    const extra = details.getByRole('button', { name: '市场数据与交易规格' })
    if (await extra.count()) await extra.click()
    await expect(details.getByRole('region', { name: '交易规格' })).toContainText('最小变动价位')
    await expect(details.getByTestId('sd-stats')).toContainText('关键统计')
    await expect(details.locator('.kc-sd-summary')).not.toContainText('最小变动价位')
    const meta = (await details.locator('.kc-sd-meta').boundingBox())!
    const price = (await details.locator('[data-slot="symbol-info-price"]').boundingBox())!
    expect(meta.y + meta.height).toBeLessThanOrEqual(price.y + 1)
    await expect(details.getByTestId('sd-stats')).toContainText('24 小时成交额')
    const toggle = details.getByRole('button', { name: '展开或收起关键统计' })
    await toggle.click()
    await expect(details.getByText('24 小时成交额', { exact: true })).toBeHidden()
    await expect(details.locator('[data-key="daily-volume"]')).toBeVisible()
    await toggle.click()
    await expect(details.getByText('24 小时成交额', { exact: true })).toBeVisible()
    await expect(details.locator('[data-slot="performance-cell"]')).toHaveCount(6)
    await expect(details.getByRole('region', { name: '季节性' })).toBeVisible()
    await details.getByRole('button', { name: '更多季节性' }).click()
    await expect(details.getByText('按日线收盘价对比历年累计涨跌幅')).toBeVisible()
    await details.getByRole('button', { name: '收起季节性' }).click()
    const technical = details.getByRole('region', { name: '技术指标', exact: true })
    await expect(technical.locator('[data-slot="card"] .k-rating-word')).toBeVisible()
    const card = technical.locator('[data-slot="card"]')
    const bounds = (await card.boundingBox())!
    for (const part of ['.k-rating svg', '.k-rating-word']) {
      const box = (await card.locator(part).boundingBox())!
      expect(Math.abs(box.x + box.width / 2 - (bounds.x + bounds.width / 2))).toBeLessThan(1)
    }
    await expect(
      details.getByRole('region', { name: '季节性' }).locator('[data-slot="card"] [data-slot="seasonal-chart"]'),
    ).toBeVisible()
    const more = technical.getByRole('button', { name: '技术指标明细' })
    await more.click()
    await expect(technical.locator('[data-slot="rating-detail"]')).toBeVisible()
    await more.click()
    await expect(technical.locator('[data-slot="rating-detail"]')).toBeHidden()
    const top = (await code.boundingBox())!.y
    await details.getByRole('heading', { name: '概览' }).scrollIntoViewIfNeeded()
    await expect(details.getByRole('heading', { name: '概览' })).toBeInViewport()
    await expect.poll(async () => (await code.boundingBox())!.y).toBeCloseTo(top, 0)
    await details.locator('.kc-sd-meta').scrollIntoViewIfNeeded()
  })

  await test.step('2. 焦点在详情里按 ]：换到自选的下一行；按 [ 回来；同组的自选也跟着选中', async () => {
    const order = await shown()
    await details.locator('.k-syminfo-quote').click()
    await page.keyboard.press(']')
    await expect(code).toHaveText(order[1])
    await expect(nav).toHaveCount(0)
    await expect(watchlist.getByRole('row').filter({ hasText: order[1] }).first()).toHaveClass(/is-opened/)
    await page.keyboard.press('[')
    await expect(code).toHaveText(order[0])
  })

  await test.step('详情和自选都没有行内笔记', async () => {
    await expect(details.locator('[data-slot="symbol-note-trigger"]')).toHaveCount(0)
    const first = watchlist
      .getByRole('row')
      .filter({ hasText: (await shown())[0] })
      .first()
    await first.hover()
    await expect(first.locator('[data-slot="symbol-note-trigger"]')).toHaveCount(0)
  })

  await test.step('3. 自选按「品种」列排序：顺序跟着变，] 走的是排序后的下一只', async () => {
    const before = await shown()
    await watchlist.getByRole('columnheader', { name: '品种' }).click()
    await expect.poll(shown).not.toEqual(before)
    const sorted = await shown()
    const at = sorted.indexOf(before[0])
    await expect(nav).toHaveCount(0)
    expect(at).toBeLessThan(sorted.length - 1)
    await details.locator('.k-syminfo-quote').click()
    await page.keyboard.press(']')
    await expect(code).toHaveText(sorted[at + 1])
  })

  await test.step('4. 走到最后一只：再按 ] 停住不循环', async () => {
    const sorted = await shown()
    await watchlist
      .getByRole('row')
      .filter({ hasText: sorted.at(-1)! })
      .first()
      .click()
    await expect(code).toHaveText(sorted.at(-1)!)
    await expect(nav).toHaveCount(0)
    await details.locator('.k-syminfo-quote').click()
    await page.keyboard.press(']')
    await expect(nav).toHaveCount(0)
    await expect(code).toHaveText(sorted.at(-1)!)
  })
})
