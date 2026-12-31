// SPDX-License-Identifier: AGPL-3.0-only
// 最坏情况的数据：本机服务的回答进页面时换掉内容，产品代码不动。挑轴照 break 与 break-ui 两份技能：
// 只留面板真接收的那几条轴（别人写的字、条数），不造接口不允许的值（空值、重复的键），免得报出假毛病。
// long 是超长的名字、标题和很大的金额；one 是只有一行；empty 是一行也没有。

export type Worst = 'long' | 'one' | 'empty'
export const WORST: Worst[] = ['long', 'one', 'empty']

/** 在页面脚本之前装上（page.addInitScript）：换过几张表记在 window.sweepTables。 */
export function installWorst(mode: Worst) {
  const w = window as unknown as { sweepTables: number }
  w.sweepTables = 0
  type Row = Record<string, unknown>
  const long = (row: Row): Row => {
    // 个股的名字按真实最长的简称给；板块、席位、标题这些没有字数上限的给得更长。
    const stock = Object.values(row).some((v) => typeof v === 'string' && /^(SSE|SZSE|BSE|XSHG|XSHE|\d{6})/.test(v))
    return Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        if (typeof value === 'number' && /amount|turnover|volume|cap$|inflow|outflow/i.test(key))
          return [key, value * 1000]
        if (typeof value !== 'string' || !/[\u4e00-\u9fff]/.test(value)) return [key, value]
        if (/title|content|summary|detail/i.test(key)) return [key, value.repeat(Math.ceil(120 / value.length))]
        if (/^name$|stockName$/i.test(key) && stock) return [key, `*ST${`${value}集团`.slice(0, 4)}`]
        if (/name$|board$|theme$|concept$|industry$|seat$/i.test(key)) return [key, `${value}与可信数据空间概念`]
        return [key, value]
      }),
    )
  }
  const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value)
  /** 里层的字照样换长；只有整张表（消息体本身，或它的 rows）才减条数，别的数组减了可能是接口不允许的。 */
  const deep = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(deep)
      : isRow(value)
        ? long(Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, deep(inner)])))
        : value
  const table = (rows: unknown[]) => {
    w.sweepTables++
    return mode === 'empty' ? [] : mode === 'one' ? rows.slice(0, 1) : rows.map(deep)
  }
  const change = (body: unknown): unknown => {
    if (Array.isArray(body)) return body.some(isRow) ? table(body) : body
    if (!isRow(body) || 'sources' in body) return body
    if (Array.isArray(body.rows)) return { ...body, rows: table(body.rows) }
    if (mode !== 'long') return body
    w.sweepTables++
    return deep(body)
  }
  const parse = JSON.parse
  JSON.parse = (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) => {
    const value: unknown = parse(text, reviver)
    return isRow(value) && value.type === 'data' && 'body' in value ? { ...value, body: change(value.body) } : value
  }
}
