// SPDX-License-Identifier: AGPL-3.0-only
import { EmphasisProvider, type Emphasis } from '@katana-ui/react'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../i18n/i18n'
import { PulseView } from './adapters/PulseView'
import { DataTable } from './adapters/DataTable'
import { open, resolve } from './ashare-test-env'
import { ashareTools } from './ashare-tools'
import { formatValue, type ValueFormat } from './format'
import { headlineSegments } from './headline'
import { valueOf } from './cn-pieces'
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
    if (item.component === 'Table' || item.component === 'GroupedList' || item.component === 'ThemePool') {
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
    } else if (item.component === 'MarketPulse') {
      // 市场全景条：读数是金额的（涨停成交额、封单估算、成交额）由 KatanaUI 的件按万 / 亿写；这里按它真的渲染出来的字扫。
      const resolved = async (map: unknown) =>
        Object.fromEntries(
          await Promise.all(
            Object.entries((map ?? {}) as Record<string, unknown>).map(async ([key, call]) => {
              const raw = await resolve<unknown>(context, call, (got) => got !== undefined)
              return [key, valueOf(raw, String).value] as const
            }),
          ),
        )
      const counts = await resolved(spec.counts)
      const readings = await resolved(spec.readings)
      tables.push(
        text(
          renderToStaticMarkup(
            <I18nProvider i18n={i18n}>
              <PulseView counts={counts as never} readings={readings as never} />
            </I18nProvider>,
          ),
        ),
      )
    } else if (item.component === 'Headline') {
      const parts = await resolve<unknown[]>(context, spec.parts, (got) => Array.isArray(got))
      values.push(...headlineSegments(parts).map((segment) => segment.text))
    }
  }
  return { tables, values }
}

describe('A 股工具的渲染输出：金额与读数写万 / 亿，不出现 M / B', () => {
  // 一个工具一条（#2743）：原来 54 个工具挤在一条里约 2.6 秒，CI 负载下翻倍就越过 5 秒默认超时；
  // 拆开后单条最慢的 cn-similar-days 本机约 0.5 秒。各条按声明顺序串行跑，下面的汇总条读它们记下的数。
  const amountsByTool = new Map<string, number>()

  it.each(ashareTools.map((tool) => tool.id))('%s 渲染出来的表与读数里没有英文量级写法', async (id) => {
    const out = await rendered(id)
    let amounts = 0
    for (const chunk of [...out.tables, ...out.values]) {
      expect(chunk, `${id}: ${chunk.slice(0, 200)}`).not.toMatch(ENGLISH_UNIT)
      if (/[万亿]/.test(chunk)) amounts += 1
    }
    amountsByTool.set(id, amounts)
  })

  it('上面每个工具都扫到了，且好几个工具的表与读数里真有万 / 亿（防整个扫描什么都没扫到）', () => {
    expect(amountsByTool.size).toBe(ashareTools.length)
    const amounts = [...amountsByTool.values()].reduce((sum, count) => sum + count, 0)
    expect(amounts).toBeGreaterThan(8)
  })

  it('涨停池、涨幅榜、两市成交额读数里的金额是万 / 亿，原数不变（排序仍按原数）', async () => {
    const pools = await rendered('cn-limit-pools')
    expect(pools.tables.join(' ')).toMatch(/\d[万亿]/)
    const breadth = await rendered('cn-market-breadth')
    expect(breadth.tables.join(' ')).toMatch(/\d亿/)
    const pulse = await rendered('cn-market-pulse')
    expect(pulse.tables.join(' ')).toMatch(/\d亿/)
  })
})

describe('市场全景条的分布柱档名', () => {
  const html = (labels: string[]) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PulseView
          counts={{ rising: 1, falling: 1, limitUp: 1, limitDown: 1, flat: 1 }}
          readings={{}}
          buckets={labels.map((label) => ({ label, count: 3, tone: 'neutral' as const }))}
        />
      </I18nProvider>,
    )

  it('区间档上下两行写两端，开口档去掉百分号，完整写法放悬停；件的省略号截不到它们', () => {
    const out = html(['<-7%', '-7~-5%', '0~3%', '>7%', '平', '跌停'])
    expect(out).toContain('<span class="kc-an-bin" title="-7~-5%"><span>-7~</span><span>-5</span></span>')
    // 开口档与两个字的档名拆成两段：平时一行，柱区窄了折成上下两行（#2870）。
    expect(out).toContain('<span class="kc-an-bin is-fold" title="&lt;-7%"><span>&lt;</span><span>-7</span></span>')
    expect(out).toContain('<span class="kc-an-bin is-fold" title="&gt;7%"><span>&gt;</span><span>7</span></span>')
    expect(out).toContain('<span class="kc-an-bin is-fold"><span>跌</span><span>停</span></span>')
    expect(out).toContain('>平<')
  })
})

describe('报头格里的分布柱高（1600×900 下三行高的报头只有约 90px）', () => {
  const plotHeight = (emphasis: Emphasis | null) => {
    const pulse = (
      <PulseView
        counts={{ rising: 1, falling: 1, limitUp: 1, limitDown: 1, flat: 1 }}
        readings={{}}
        buckets={[{ label: '平', count: 3, tone: 'neutral' as const }]}
      />
    )
    const html = renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        {emphasis ? <EmphasisProvider value={emphasis}>{pulse}</EmphasisProvider> : pulse}
      </I18nProvider>,
    )
    return /class="k-dist-plot"[^>]*style="[^"]*height:(\d+)px/.exec(html)?.[1]
  }

  it('报头（hero）的柱区 36px，不像别处用件默认的 52px：加柱顶家数与两行档名共 82px，装得进格子，最高柱顶的数与档名第二行不被裁', () => {
    expect(plotHeight('hero')).toBe('36')
    expect(plotHeight('standard')).toBe('52')
    expect(plotHeight(null)).toBe('52')
  })
})
