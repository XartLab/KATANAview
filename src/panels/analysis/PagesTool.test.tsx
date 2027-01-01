// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { IndexLines } from './PagesTool'
import { indexLines } from './use-index-lines'
import { afterFailure, loadedTable, type BoardTable } from './use-board-dataset'

const tables = new Map<string, BoardTable>()
beforeAll(() => activateLocale('zh-CN'))
const time = Date.parse('2026-06-02T10:00:00+08:00')
const html = () =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <IndexLines {...indexLines('', tables.get('cn.indices')!, tables.get('cn.intraday')!, 'cn')} />
    </I18nProvider>,
  )
it.each([
  ['cn.indices', '报价停更', '分时停更'],
  ['cn.intraday', '分时停更', '报价停更'],
])('指数工具条独立标出 %s 停更，恢复后消失', (failed, label, other) => {
  function refresh(value: number, fail = false) {
    for (const dataset of ['cn.indices', 'cn.intraday']) {
      const loaded = loadedTable(
        dataset,
        {
          dataset,
          asOf: time,
          availableAt: time,
          source: { provider: 'eastmoney', fallback: false },
          rows: [{ symbol: '000001.XSHG', time, changePercent: fail && dataset === failed ? 1 : value }],
        },
        time,
      )
      tables.set(
        dataset,
        fail && dataset === failed ? afterFailure(loaded, dataset, new Error('断线'), time + 1).table : loaded.table,
      )
    }
    return html()
  }
  expect(refresh(1)).not.toContain('停更')
  const stale = refresh(-2, true)
  expect.soft(stale).toContain(label)
  expect(stale).not.toContain(other)
  expect(stale).toContain(failed === 'cn.indices' ? 'M0.0 17.0' : '2.00%')
  expect(refresh(3)).not.toContain('停更')
})
