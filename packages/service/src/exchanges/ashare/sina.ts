// SPDX-License-Identifier: AGPL-3.0-only
// 新浪的复权因子（#462 调研笔记第 1、2 节，2026-10-21 读；照事实自己写）：
// - finance.sina.com.cn/realstock/company/{sh|sz|bj}{code}/hfq.js → `var sh600519hfq={total:…,data:[{d:"2024-06-19",f:"8.61"},…]}`，
//   最新在前；hfq 是比例口径的乘数（qfq.js 是同一组数的除数形式，不另取）。不支持的品种回空的 data。
//   键名带不带引号各家抄本写法不一（这个容器连不上新浪，没法当场核对），所以按 d、f 两个键逐对认，不整段当 JSON 解。
// - 限频很严：akshare 文档说多次获取容易封 IP，社区实测 1 秒间隔 200 次被封、5 秒可行（#462 调研笔记）。
//   所以请求口串行、至少隔 5 秒，按需逐只取、结果缓存（factors.ts），不轮询全市场。

import { UpstreamError, type Provider } from './http.ts'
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
