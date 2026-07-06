// 新浪财经 hq.sinajs.cn 实时行情解析（A股快照 + 买五卖五 5 档深度）。
// 纯函数层：符号转换 / 单行解析 / 盘中判定。API 路由（app/api/aquote/route.ts）与
// live-source 消费本模块，浏览器不直接打新浪（跨域被封 + 需 Referer，必须服务端代理）。
//
// 数据边界（Evidence-first 铁律）：新浪快照给的是 price/prevClose/OHLC/量额 + 5 档挂单，
// 这些是真实盘口；tape 逐笔与 footprint 本接口不提供，仍走 fixture 并诚实标 FIXTURE，
// 绝不用快照 delta 伪造成"真逐笔"。

/** 一档挂单：[价格, 手数]（新浪原始量单位=股，本层已转手 = 股/100 四舍五入） */
export type DepthLevel = [price: number, lots: number]

export type LiveQuote = {
  /** KATANAview 符号（如 600519.SS） */
  symbol: string
  /** 新浪返回的中文名（GBK 解码；失败时为空串，由调用方用本地名兜底） */
  name: string
  price: number
  prevClose: number
  open: number
  high: number
  low: number
  /** 累计成交量（股） */
  volume: number
  /** 累计成交额（元） */
  amount: number
  /** 买一→买五：[价, 手]，best 在 index 0 */
  bids: DepthLevel[]
  /** 卖一→卖五：[价, 手]，best 在 index 0 */
  asks: DepthLevel[]
  /** 新浪快照时间戳字符串（"YYYY-MM-DD HH:MM:SS"），解析失败为空串 */
  ts: string
}

/**
 * KATANAview 符号 → 新浪代码。
 * 600519.SS → sh600519 / 300750.SZ → sz300750 / 830799.BJ → bj830799。
 * 裸 6 位数字（用户直接给代码清单时）按首位推断交易所：6/9→sh，0/2/3→sz，4/8→bj。
 * 非 A 股（.HK/其它）返回 null，调用方跳过。
 */
export function toSinaCode(symbol: string): string | null {
  const s = symbol.trim().toUpperCase()
  const m = s.match(/^(\d{6})\.(SS|SZ|BJ)$/)
  if (m) {
    const ex = m[2] === 'SS' ? 'sh' : m[2] === 'SZ' ? 'sz' : 'bj'
    return ex + m[1]
  }
  const bare = s.match(/^(\d{6})$/)
  if (bare) {
    const first = bare[1][0]
    if (first === '6' || first === '9') return 'sh' + bare[1]
    if (first === '4' || first === '8') return 'bj' + bare[1]
    return 'sz' + bare[1]
  }
  return null
}

/** 新浪代码 → KATANAview 符号（sh600519 → 600519.SS），供解析回填 symbol。 */
export function fromSinaCode(code: string): string {
  const m = code.match(/^(sh|sz|bj)(\d{6})$/)
  if (!m) return code
  const suffix = m[1] === 'sh' ? '.SS' : m[1] === 'sz' ? '.SZ' : '.BJ'
  return m[2] + suffix
}

function lots(shares: string): number {
  const n = Number(shares)
  if (!Number.isFinite(n)) return 0
  return Math.round(n / 100)
}

function num(x: string): number {
  const n = Number(x)
  return Number.isFinite(n) ? n : 0
}

/**
 * 解析单行 `var hq_str_sh600519="名,开,昨收,现价,高,低,买1价,卖1价,量,额,买1量,买1价,...";`。
 * 返回 null 的情形：格式不符、payload 为空串（新浪对未知代码回空）、现价与昨收皆 0（停牌/无效）。
 */
export function parseSinaLine(line: string): LiveQuote | null {
  const m = line.match(/var\s+hq_str_(\w+)\s*=\s*"([^"]*)"/)
  if (!m) return null
  const code = m[1]
  const payload = m[2]
  if (!payload) return null
  const f = payload.split(',')
  // A 股快照至少 32 段；不足视为非股票品种（指数段布局不同）或残缺
  if (f.length < 32) return null

  const price = num(f[3])
  const prevClose = num(f[2])
  if (price === 0 && prevClose === 0) return null

  const bids: DepthLevel[] = []
  const asks: DepthLevel[] = []
  // 买 1-5：量在 [10,12,14,16,18]，价在 [11,13,15,17,19]
  for (let i = 0; i < 5; i++) {
    const vol = lots(f[10 + i * 2])
    const p = num(f[11 + i * 2])
    if (p > 0) bids.push([p, vol])
  }
  // 卖 1-5：量在 [20,22,24,26,28]，价在 [21,23,25,27,29]
  for (let i = 0; i < 5; i++) {
    const vol = lots(f[20 + i * 2])
    const p = num(f[21 + i * 2])
    if (p > 0) asks.push([p, vol])
  }

  const date = f[30] ?? ''
  const time = f[31] ?? ''
  return {
    symbol: fromSinaCode(code),
    name: f[0] ?? '',
    price,
    prevClose,
    open: num(f[1]),
    high: num(f[4]),
    low: num(f[5]),
    volume: num(f[8]),
    amount: num(f[9]),
    bids,
    asks,
    ts: date && time ? `${date} ${time}` : '',
  }
}

/** 解析整段新浪响应（多行），跳过无效行。 */
export function parseSinaResponse(text: string): LiveQuote[] {
  const out: LiveQuote[] = []
  for (const line of text.split('\n')) {
    const q = parseSinaLine(line)
    if (q) out.push(q)
  }
  return out
}

/**
 * 是否 A 股连续竞价时段（沪深：周一至周五 09:30-11:30 / 13:00-15:00，北京时间）。
 * 以 UTC 毫秒 +8h 折算北京墙钟，避免依赖服务器本地时区。
 * 注：不含集合竞价（09:15-09:25 / 14:57-15:00 收盘集合），也不排除法定节假日
 * （无内置节假日表）——盘外/节假日新浪返回上一收盘冻结值，调用方据 ts 陈旧度另判 STALE。
 */
export function isAShareMarketOpen(utcMs: number = Date.now()): boolean {
  const cst = new Date(utcMs + 8 * 3600 * 1000)
  const day = cst.getUTCDay() // 0=周日 6=周六
  if (day === 0 || day === 6) return false
  const mins = cst.getUTCHours() * 60 + cst.getUTCMinutes()
  const morning = mins >= 9 * 60 + 30 && mins <= 11 * 60 + 30
  const afternoon = mins >= 13 * 60 && mins <= 15 * 60
  return morning || afternoon
}
