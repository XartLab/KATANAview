// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { listOf, type Problem } from '../i18n/problem'

// 看板的「网页」格（#2746，TSP D13，决策记录 0040 的 2026-12-06 修订）：在一格里嵌一个 https 网页，只做参考。
// 这里只有纯函数：网址校验、联动品种占位替换、预设、格子输入值的读写；画在 panels/analysis/WebPageTile。
// 思路参照 tick-stock-panel（MIT）的看板外部链接组件：frontend/src/components/dashboard/ExternalLinkWidget.tsx 与
// layout.ts 的 sanitizeExtUrl（提交 51f09291b372f8da2b7e9549e5ebdc640a1d6cd8，2026-12-06 读）。照它的两条：拒绝跟本应用同源的网址
// （同源页面配 allow-scripts + allow-same-origin 等于没有 sandbox）、常驻来源与「新窗口打开」。没抄代码；比它多的是只收 https、
// 不收带账号密码的网址、联动品种占位、预设与拒嵌的预设直接给出路。

/** 看板里这一格的工具编号。 */
export const WEB_PAGE_TOOL = 'web-page'

/**
 * 网址最长多少字：2048，照 sitemaps.org 协议对网址长度的上限（「must be less than 2,048 characters」，2026-12-06 凭记忆，待核对）；
 * TSP 是 500。看板布局整体上限 16000 字（board.ts 的 MAX_BOARD_CHARS），一格 2048 放得下。
 */
export const MAX_WEB_URL = 2048

/** 联动品种的占位：在网址里写 {code} 这样的一段，换成联动品种的值。A 股常见的三种写法都拼得出来（见 PLACEHOLDERS 的例子）。 */
export const PLACEHOLDERS = ['code', 'exchange', 'EXCHANGE'] as const
export type Placeholder = (typeof PLACEHOLDERS)[number]

/** 占位的说明（设置里列出来）：例子按贵州茅台 600519.XSHG 写。 */
export const PLACEHOLDER_EXAMPLES: Readonly<Record<Placeholder, string>> = {
  code: '600519',
  exchange: 'sh',
  EXCHANGE: 'SH',
}

/** A 股三家交易所（品种 id 的场所段，决策记录 0044）→ 网址里常见的前缀。 */
const CN_PREFIX: Readonly<Record<string, string>> = { XSHG: 'sh', XSHE: 'sz', BJSE: 'bj' }

const PLACEHOLDER = /\{([^{}]*)\}/g
const isPlaceholder = (name: string): name is Placeholder => (PLACEHOLDERS as readonly string[]).includes(name)

/** 网址里写到的占位（去重，按出现次序）。 */
export function placeholdersIn(template: string): string[] {
  return [...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1]))]
}

/** 校验时的环境：本应用自己的来源（拒绝同源）、本机 http 收不收（只在开发与本机预览里收）。 */
export type WebEnv = { appOrigin: string; loopbackHttp: boolean }

export type WebCheck = { ok: true; url: string; host: string } | { ok: false; reason: Problem }

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])
export const isLoopbackHost = (host: string): boolean => LOOPBACK_HOSTS.has(host)

/**
 * 一个完整的网址能不能嵌（已经换好了占位）：只收 https；env.loopbackHttp 时另收 http://localhost、http://127.0.0.1；
 * 不收带账号密码的、跟本应用同源的。不能嵌的给出中文原因，不悄悄改写网址（不自动补 https://）。
 */
export function checkWebUrl(text: string, env: WebEnv): WebCheck {
  const raw = text.trim()
  if (raw === '') return { ok: false, reason: msg`还没填网址` }
  if (raw.length > MAX_WEB_URL) return { ok: false, reason: msg`网址太长：${raw.length} 个字，最多 ${MAX_WEB_URL} 个` }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: msg`不是完整的网址：要以 https:// 开头` }
  }
  const loopback = isLoopbackHost(url.hostname)
  if (url.protocol === 'http:') {
    if (!loopback) return { ok: false, reason: msg`只收 https：http 是明文传输，对方的页面可能被中途改掉` }
    if (!env.loopbackHttp) return { ok: false, reason: msg`本机的 http 页面只在开发时能嵌，正式版只收 https` }
  } else if (url.protocol !== 'https:') {
    const scheme = url.protocol
    return { ok: false, reason: msg`只收 https 网址，不收 ${scheme} 开头的` }
  }
  if (url.username !== '' || url.password !== '')
    return { ok: false, reason: msg`网址里不能带用户名或密码：嵌进来的页面会看到它们` }
  if (url.origin === env.appOrigin)
    return { ok: false, reason: msg`不能嵌本应用自己的页面：同源的页面在格子里不受隔离` }
  return { ok: true, url: url.href, host: url.host }
}

/** 联动品种拆出来的值：A 股有交易所前缀，别的品种只有代码。 */
type SymbolParts = { code: string; exchange: string | null }

function symbolParts(ref: string): SymbolParts {
  const dot = ref.lastIndexOf('.')
  const code = dot > 0 ? ref.slice(0, dot) : ref
  const venue = dot > 0 ? ref.slice(dot + 1) : ''
  return { code, exchange: CN_PREFIX[venue] ?? null }
}

/** 预设只认哪几家交易所（场所 id）；不写是都认。 */
export type WebFill =
  | { ok: true; url: string }
  /** 网址里有占位，联动组还没选品种。 */
  | { ok: false; kind: 'no-symbol'; reason: Problem }
  /** 占位换不了：认不得的占位、不是 A 股却要交易所前缀、预设不认这家交易所。 */
  | { ok: false; kind: 'symbol'; reason: Problem }

/**
 * 把网址里的占位换成联动品种的值（换进去的值按网址编码）：
 * - {code}：品种 id 点前面那段（A 股是 6 位代码 600519；别的品种是交易所原始代码）；
 * - {exchange} / {EXCHANGE}：A 股的交易所前缀 sh、sz、bj（大写 SH、SZ、BJ）；不是沪深北的品种换不了。
 * 拼法：sh600519 写 {exchange}{code}，SH600519 写 {EXCHANGE}{code}，600519.SH 写 {code}.{EXCHANGE}。
 * venues 给了（预设只认某几家交易所）就要联动品种在其中。没有占位的网址原样返回，不看品种。
 */
export function fillWebUrl(template: string, symbol: string | null, venues?: readonly string[]): WebFill {
  const names = placeholdersIn(template)
  const unknown = names.filter((name) => !isPlaceholder(name))
  if (unknown.length > 0) {
    const bad = listOf(unknown.map((name) => `{${name}}`))
    const known = listOf(PLACEHOLDERS.map((name) => `{${name}}`))
    return { ok: false, kind: 'symbol', reason: msg`认不得的占位 ${bad}：能用的是 ${known}` }
  }
  if (names.length === 0) return { ok: true, url: template }
  if (symbol === null || symbol === '')
    return { ok: false, kind: 'no-symbol', reason: msg`这个网址要联动品种的代码：在同一联动组里选一个品种` }
  const parts = symbolParts(symbol)
  const venue = symbol.slice(symbol.lastIndexOf('.') + 1)
  if (venues && !venues.includes(venue)) {
    const allowed = listOf(
      venues.map((id) => CN_PREFIX[id]?.toUpperCase() ?? id),
      'disjunction',
    )
    const code = parseSymbolRef(symbol).code
    return { ok: false, kind: 'symbol', reason: msg`这个预设只认 ${allowed} 的代码，联动品种 ${code} 不是` }
  }
  if (parts.exchange === null && names.some((name) => name === 'exchange' || name === 'EXCHANGE')) {
    const code = parseSymbolRef(symbol).code
    return { ok: false, kind: 'symbol', reason: msg`联动品种 ${code} 不是沪深北的 A 股，网址里的交易所前缀换不了` }
  }
  const value = (name: Placeholder): string =>
    name === 'code' ? parts.code : name === 'exchange' ? parts.exchange! : parts.exchange!.toUpperCase()
  return {
    ok: true,
    url: template.replace(PLACEHOLDER, (_whole, name: Placeholder) => encodeURIComponent(value(name))),
  }
}

/**
 * 预设：常用的 A 股公告与行情页，都带 {code} 一类的占位。出处是各站页面的网址（2026-12-06 用 curl 读：状态码与 X-Frame-Options、
 * Content-Security-Policy 的 frame-ancestors）；页面内容没在浏览器里逐个核对。
 * refuses：对方的响应头不许别的网站嵌（frame-ancestors 只列了它自己的域名），格子不放 iframe，直接给「在浏览器打开」。
 */
export type WebPreset = {
  id: string
  name: Problem
  url: string
  /** 只认这几家交易所的代码（场所 id）。 */
  venues: readonly string[]
  refuses?: true
}

export const WEB_PRESETS: readonly WebPreset[] = [
  {
    // 2026-12-06 读：quote.eastmoney.com/sh600519.html 与 sz000001.html 都是 200、没有 X-Frame-Options 与 frame-ancestors；
    // 北交所的 bj430047.html 是 404，北交所的写法待核对，先只认沪深。
    id: 'eastmoney-quote',
    name: msg`东方财富 · 个股行情`,
    url: 'https://quote.eastmoney.com/{exchange}{code}.html',
    venues: ['XSHG', 'XSHE'],
  },
  {
    // 2026-12-06 读：data.eastmoney.com/notices/stock/600519.html 是 200，标题「贵州茅台（600519）公告列表」，没有限制嵌入的头。北交所没试。
    id: 'eastmoney-notices',
    name: msg`东方财富 · 个股公告`,
    url: 'https://data.eastmoney.com/notices/stock/{code}.html',
    venues: ['XSHG', 'XSHE'],
  },
  {
    // 2026-12-06 读：www.cninfo.com.cn/new/disclosure/stock?stockCode=600519&orgId=gssh0600519 是 200，CSP 里没有 frame-ancestors。
    // orgId 照沪深上市公司常见的「gs + 交易所 + 0 + 代码」拼（gssh0600519、gssz0000001），个别公司的 orgId 不是这个写法（待核对）。
    id: 'cninfo',
    name: msg`巨潮资讯 · 个股公告`,
    url: 'https://www.cninfo.com.cn/new/disclosure/stock?stockCode={code}&orgId=gs{exchange}0{code}',
    venues: ['XSHG', 'XSHE'],
  },
  {
    // 2026-12-06 读：www.sse.com.cn/assortment/stock/list/info/announcement/index.shtml?productId=600519 是 200，
    // CSP 写 frame-ancestors *.sse.com.cn *.sseinfo.com：不许别的网站嵌，所以标 refuses。
    id: 'sse',
    name: msg`上交所 · 公司公告`,
    url: 'https://www.sse.com.cn/assortment/stock/list/info/announcement/index.shtml?productId={code}',
    venues: ['XSHG'],
    refuses: true,
  },
  {
    // 待核对：2026-12-06 从沙箱连 www.szse.cn 被重置（Recv failure），网址写法与嵌不嵌都没读到；凭深交所「信息披露 › 上市公司公告」的页面地址写。
    id: 'szse',
    name: msg`深交所 · 公司公告`,
    url: 'https://www.szse.cn/disclosure/listed/notice/index.html?stock={code}',
    venues: ['XSHE'],
  },
]

export const webPreset = (id: string | null): WebPreset | undefined =>
  id === null ? undefined : WEB_PRESETS.find((preset) => preset.id === id)

/**
 * 缩放档（百分比）：照 Chromium 的预设缩放档（components/zoom/page_zoom_constants.cc 的 kPresetZoomFactors，凭记忆，待核对），
 * 取 50% 到 200% 这一段：格子小，再小看不清，再大不如放大整格。
 */
export const WEB_ZOOMS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200] as const
export const DEFAULT_ZOOM = 100

/** 这一格存的输入值（看板布局里这一格名下 params 的文本，跟分析工具的输入值同一个位置）。 */
export type WebParams = {
  /** 选的预设；null 是自己填的网址。 */
  preset: string | null
  /** 自己填的网址（可带占位）；选了预设时不用它。 */
  url: string
  zoom: number
}

export const EMPTY_WEB_PARAMS: WebParams = { preset: null, url: '', zoom: DEFAULT_ZOOM }

/** 读输入值：写坏了、认不得的预设、不在档上的缩放都当没写，不猜。 */
export function readWebParams(text: string): WebParams {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return EMPTY_WEB_PARAMS
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EMPTY_WEB_PARAMS
  const { preset, url, zoom } = raw as Record<string, unknown>
  return {
    preset: typeof preset === 'string' && webPreset(preset) ? preset : null,
    // 不截断：截掉一段可能正好切在占位中间，换出一个错的网址还当能打开（#2753 Codex 意见）；过长的交给 checkTemplate 拒。
    url: typeof url === 'string' ? url : '',
    zoom: typeof zoom === 'number' && (WEB_ZOOMS as readonly number[]).includes(zoom) ? zoom : DEFAULT_ZOOM,
  }
}

/** 写输入值：只写有意义的项（选了预设不写网址，缩放是默认不写）。 */
export function webParamsText(params: WebParams): string {
  return JSON.stringify({
    ...(params.preset ? { preset: params.preset } : { url: params.url }),
    ...(params.zoom !== DEFAULT_ZOOM ? { zoom: params.zoom } : {}),
  })
}

/** 自建嵌入页的面板参数只存缩放值（默认不写）；网址始终取自页面定义（#3473）。 */
export function embedZoomText(zoom: number): string {
  return zoom !== DEFAULT_ZOOM && (WEB_ZOOMS as readonly number[]).includes(zoom) ? JSON.stringify({ zoom }) : ''
}

/** 读自建嵌入页的缩放值；旧参数里若混入了网址，一并丢掉只留缩放（#3473）。 */
export function readEmbedZoom(text: string): number {
  return readWebParams(text).zoom
}

/** 上一档 / 下一档缩放；到头了原样。 */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const index = WEB_ZOOMS.indexOf(zoom as (typeof WEB_ZOOMS)[number])
  const at = index === -1 ? WEB_ZOOMS.indexOf(DEFAULT_ZOOM) : index
  return WEB_ZOOMS[Math.min(WEB_ZOOMS.length - 1, Math.max(0, at + direction))]
}

/** 这一格要嵌的网页：先换占位、再校验；预设的网址同样过一遍。 */
export type WebTarget =
  | { state: 'empty' }
  | { state: 'invalid'; reason: Problem; template: string }
  /** host：按样例换好占位的网址的域名（地址条照样写来源）。 */
  | { state: 'no-symbol'; reason: Problem; template: string; host: string }
  | { state: 'symbol'; reason: Problem; template: string; host: string }
  | { state: 'ready'; url: string; host: string; refuses: boolean; preset: WebPreset | undefined }

const templateOf = (params: WebParams): string => webPreset(params.preset)?.url ?? params.url.trim()

/**
 * 不看联动品种，网址本身对不对（设置里点「打开」时查，不对就不存）：认不得的占位、按样例（600519、sh、SH）换好占位后过 checkWebUrl。
 * 能存返回 { ok: true, host }（样例网址的域名，地址条在没选品种时也写得出来源）。
 */
export function checkTemplate(
  params: WebParams,
  env: WebEnv,
): { ok: true; host: string } | { ok: false; reason: Problem } {
  const template = templateOf(params)
  if (template === '') return { ok: false, reason: msg`还没填网址` }
  // 模板本身也封顶（不只看换好占位的样例）：存下去的就是模板，读回来不截断。
  if (template.length > MAX_WEB_URL)
    return { ok: false, reason: msg`网址太长：${template.length} 个字，最多 ${MAX_WEB_URL} 个` }
  const unknown = placeholdersIn(template).filter((name) => !isPlaceholder(name))
  if (unknown.length > 0) {
    const bad = listOf(unknown.map((name) => `{${name}}`))
    const known = listOf(PLACEHOLDERS.map((name) => `{${name}}`))
    return { ok: false, reason: msg`认不得的占位 ${bad}：能用的是 ${known}` }
  }
  const sample = template.replace(PLACEHOLDER, (_whole, name: Placeholder) => PLACEHOLDER_EXAMPLES[name])
  const checked = checkWebUrl(sample, env)
  return checked.ok ? { ok: true, host: checked.host } : checked
}

/**
 * 输入值加联动品种 → 要嵌的网页。先不看品种查网址本身（checkTemplate），联动品种没选时也能先告诉人网址对不对。
 */
export function webTarget(params: WebParams, symbol: string | null, env: WebEnv): WebTarget {
  const preset = webPreset(params.preset)
  const template = templateOf(params)
  if (template === '') return { state: 'empty' }
  const shape = checkTemplate(params, env)
  if (!shape.ok) return { state: 'invalid', reason: shape.reason, template }
  const filled = fillWebUrl(template, symbol, preset?.venues)
  if (!filled.ok)
    return filled.kind === 'no-symbol'
      ? { state: 'no-symbol', reason: filled.reason, template, host: shape.host }
      : { state: 'symbol', reason: filled.reason, template, host: shape.host }
  const checked = checkWebUrl(filled.url, env)
  if (!checked.ok) return { state: 'invalid', reason: checked.reason, template }
  return { state: 'ready', url: checked.url, host: checked.host, refuses: preset?.refuses === true, preset }
}
