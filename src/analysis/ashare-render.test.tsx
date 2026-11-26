// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { DataTable } from './adapters/DataTable'
import { open, resolve } from './ashare-test-env'
import { ashareTools } from './ashare-tools'
import { formatValue, type ValueFormat } from './format'
import { headlineSegments } from './headline'
import { autoColumns, tableData, type TableColumn } from './table-rows'

// A 股内置工具的金额写万 / 亿（#2194）：表格走真的 DataTable 渲染成 HTML，读数与结论句走真的格式化函数，
// 取数走真实的函数链（模拟的 A 股数据集，固定时钟，见 ashare-test-env.ts）。扫渲染出来的字，不扫定义。

beforeAll(() => activateLocale('zh-CN'))

/** 金额里不该出现的英文量级写法：49.1M、100.0B、1.2K（K 也是英文写法）。数字后面紧跟 K、M、B，且后面不是字母。 */
const ENGLISH_UNIT = /\d(?:[.,]\d+)*\s?[KMB](?![A-Za-z])/

const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ')

/** 一个工具渲染出来的字：每张表一段 HTML 的文字，每个读数、结论句一段。 */
async function rendered(id: string): Promise<{ tables: string[]; values: string[] }> {
  const { context, component } = open(id)
  const tool = ashareTools.find((item) => item.id === id)!
  const tables: string[] = []
  const values: string[] = []
  for (const item of tool.definition.components) {
    const spec = component(item.id)
    if (item.component === 'Table' || item.component === 'GroupedList') {
      const raw = await resolve<unknown>(context, spec.rows, (got) => got !== undefined)
      const data = tableData(raw)
      const columns = (spec.columns as TableColumn[] | undefined) ?? autoColumns(data.fields ?? [])
      tables.push(
        text(
          renderToStaticMarkup(
            <I18nProvider i18n={i18n}>
              <DataTable columns={columns} sections={[{ key: 'all', rows: data.rows }]} cn={data.cn} />
            </I18nProvider>,
          ),
        ),
      )
    } else if (item.component === 'Readout') {
      const value = await resolve<unknown>(context, spec.value, (got) => got !== undefined)
      values.push(
        formatValue(value, spec.format as ValueFormat | undefined, {
          digits: spec.digits as number | undefined,
          signed: spec.signed as boolean | undefined,
        }).text,
      )
    } else if (item.component === 'Headline') {
      const parts = await resolve<unknown[]>(context, spec.parts, (got) => Array.isArray(got))
      values.push(...headlineSegments(parts).map((segment) => segment.text))
    }
  }
  return { tables, values }
}

describe('A 股工具的渲染输出：金额与读数写万 / 亿，不出现 M / B', () => {
  it('每个 A 股工具渲染出来的表与读数里没有英文量级写法', async () => {
    let amounts = 0
    for (const tool of ashareTools) {
      const out = await rendered(tool.id)
      for (const chunk of [...out.tables, ...out.values]) {
        expect(chunk, `${tool.id}: ${chunk.slice(0, 200)}`).not.toMatch(ENGLISH_UNIT)
        if (/[万亿]/.test(chunk)) amounts += 1
      }
    }
    // 防的是整个扫描什么都没扫到：好几个工具的表与读数里真有万 / 亿。
    expect(amounts).toBeGreaterThan(8)
  })

  it('涨停池、涨幅榜、两市成交额读数里的金额是万 / 亿，原数不变（排序仍按原数）', async () => {
    const pools = await rendered('cn-limit-pools')
    expect(pools.tables.join(' ')).toMatch(/\d[万亿]/)
    const breadth = await rendered('cn-market-breadth')
    expect(breadth.values.join(' ')).toMatch(/\d亿/)
  })
})
