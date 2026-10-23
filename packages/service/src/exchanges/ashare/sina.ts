// SPDX-License-Identifier: AGPL-3.0-only
// 新浪的复权因子（#462 调研笔记第 1、2 节，2026-10-21 读；照事实自己写）：
// - finance.sina.com.cn/realstock/company/{sh|sz|bj}{code}/hfq.js → `var sh600519hfq={"total":33,"data":[{"d":"2026-06-26", "f":"8.8825126710204000"},…]}`
//   再跟一行 /* … */ 注释；最新在前，最早一项是 1900-01-01、f 为 1（留着：那之前的价不用调）。hfq 是比例口径的乘数，qfq.js 是同一组数除以最新一项，不另取。
//   2026-10-23 在 AU-5090 实测 sh600519（33 项）、sz000001、sh688981、bj920992（北交所的 bj 前缀能用）都是 200；不带 Referer 也回同样内容，带上是照网页。
//   按 d、f 两个键逐对认，不把 JS 赋值整段剥成 JSON 解：尾巴的注释、键名引号的写法变了都不影响。
// - 限频很严：akshare 文档说多次获取容易封 IP，社区实测 1 秒间隔 200 次被封、5 秒可行（#462 调研笔记）。
//   所以请求口串行、至少隔 5 秒，按需逐只取、结果缓存（factors.ts），不轮询全市场。

import { UpstreamError, type Provider } from '../http.ts'
import { dailyBarTime } from './periods.ts'
import { tencentSymbol, type AshareSymbol } from './symbols.ts'

export const SINA_FACTOR_URL = 'https://finance.sina.com.cn/realstock/company'
export const SINA_HEADERS = { Referer: 'https://finance.sina.com.cn/' }

export type Factor = { time: number; factor: number }

// 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
const changed = () => new UpstreamError('新浪复权因子的格式不对，接口可能变了', 'format_changed')

const PAIR = /\bd\s*:\s*"(\d{4}-\d{2}-\d{2})"\s*,\s*\bf\s*:\s*"?([\d.]+(?:[eE][+-]?\d+)?)"?/g

/** hfq.js 的原文 → 因子，按生效日从早到晚。没有 data 是格式变了；data 是空的就是这只没有因子。 */
export function parseFactors(text: string): Factor[] {
  const data = /\bdata\s*:\s*\[([^\]]*)\]/.exec(text.replaceAll('"data"', 'data'))
  if (!data) throw changed()
  const body = data[1].replaceAll('"d"', 'd').replaceAll('"f"', 'f')
  // 带 s、u 两列的是 ETF 的口径（factors.ts），不是比例因子，不能只读 f。
  if (/"[su]"\s*:/.test(body)) throw changed()
  const factors = [...body.matchAll(PAIR)].map(([, date, factor]) => ({
    time: dailyBarTime('day', date),
    factor: Number(factor),
  }))
  // 认出的对数要和 data 里的项数一致：少了说明有项的写法不认得，不能静默丢。
  if (factors.length !== (body.match(/\{/g) ?? []).length || factors.some((item) => !(item.factor > 0))) throw changed()
  return factors.sort((a, b) => a.time - b.time)
}

export function createSina(provider: Provider, url: string) {
  return {
    /** 一只的后复权因子。新浪与腾讯的代码写法相同（sh600519）。 */
    factors: (symbol: AshareSymbol, signal?: AbortSignal): Promise<Factor[]> =>
      provider.request(
        `${url}/${tencentSymbol(symbol)}/hfq.js`,
        (body) => parseFactors(new TextDecoder().decode(body)),
        { signal },
      ),
  }
}

export type Sina = ReturnType<typeof createSina>
