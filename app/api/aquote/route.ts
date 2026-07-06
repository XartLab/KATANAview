// A股实时行情服务端代理：浏览器不能直接打 hq.sinajs.cn（跨域被封 + 需 Referer），
// 由本同源路由转发。新浪返回 GBK 编码，这里解码后交纯解析层（lib/sina-quote.ts）。
//
// GET /api/aquote?symbols=600519.SS,300750.SZ
//   → { quotes: LiveQuote[], marketOpen: boolean, fetchedAt: number, source: 'sina' }

import { isAShareMarketOpen, parseSinaResponse, toSinaCode } from '@/lib/sina-quote'
import { fetchTdxQuotes } from '@/lib/tdx-serve'

export const runtime = 'nodejs' // TextDecoder('gbk') 需 full-icu（Node 默认带）
export const dynamic = 'force-dynamic'

const SINA_ENDPOINT = 'https://hq.sinajs.cn/list='
// 新浪按 Referer 校验来源，缺失/错误会 403
const SINA_HEADERS = {
  Referer: 'https://finance.sina.com.cn',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
}

// 轻量上游节流：多个面板/多标签并发轮询时，1s 内复用同一批上游结果，避免刷爆新浪。
let cache: { key: string; at: number; body: string } | null = null
const THROTTLE_MS = 1000

function decodeGbk(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('gbk').decode(buf)
  } catch {
    // 兜底：full-icu 缺失时退回 latin1，中文名会乱码但数字段（ASCII）仍可解析
    return new TextDecoder('latin1').decode(buf)
  }
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const raw = (url.searchParams.get('symbols') ?? '').trim()
  if (!raw) {
    return Response.json({ error: 'missing symbols param' }, { status: 400 })
  }

  const symbols = raw.split(',').map((s) => s.trim()).filter(Boolean)

  // A股主源 = tdxcli-rs serve（全市场 + 真逐笔）；不可达/超时回落新浪快照。
  try {
    const tdx = await fetchTdxQuotes(symbols)
    if (tdx.length > 0) {
      return Response.json(
        { quotes: tdx, marketOpen: isAShareMarketOpen(), fetchedAt: Date.now(), source: 'tdx' },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
  } catch {
    // serve 未起/超时 → 落新浪
  }

  const sinaCodes: string[] = []
  for (const s of symbols) {
    const code = toSinaCode(s)
    if (code) sinaCodes.push(code)
  }
  if (sinaCodes.length === 0) {
    return Response.json({ quotes: [], marketOpen: isAShareMarketOpen(), fetchedAt: Date.now(), source: 'sina' })
  }

  const key = sinaCodes.slice().sort().join(',')
  const now = Date.now()
  let body: string
  if (cache && cache.key === key && now - cache.at < THROTTLE_MS) {
    body = cache.body
  } else {
    try {
      const res = await fetch(SINA_ENDPOINT + sinaCodes.join(','), {
        headers: SINA_HEADERS,
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      })
      if (!res.ok) {
        return Response.json({ error: `sina upstream ${res.status}`, quotes: [] }, { status: 502 })
      }
      body = decodeGbk(await res.arrayBuffer())
      cache = { key, at: now, body }
    } catch (e) {
      return Response.json(
        { error: `sina fetch failed: ${(e as Error).message}`, quotes: [] },
        { status: 502 },
      )
    }
  }

  const quotes = parseSinaResponse(body)
  return Response.json(
    { quotes, marketOpen: isAShareMarketOpen(now), fetchedAt: now, source: 'sina' },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
