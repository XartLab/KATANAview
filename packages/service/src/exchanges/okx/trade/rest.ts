// SPDX-License-Identifier: AGPL-3.0-only
import { createRatePacer } from '../../rate-rules.ts'
import { isRateLimited } from '../account/rest.ts'
import { OKX_RULES, type OkxRead, type OkxWrite } from '../rules.ts'
import type { SliceMethod } from '@katanaview/ledger'
import { redact, type OkxCredentials } from '../account/credentials.ts'
import { RestClient } from 'okx-api'
import { restClientArgs, sanitizeFailure, type OkxPrivateRestOptions } from '../account/rest.ts'
import type { OkxOrderRaw } from '../account/types.ts'
import type { TradeOutcome } from '../../direct.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 兜底的错误说明只进日志与订单备注，不给界面 */
// OKX 的写接口只经这里出去（#407）：下单、撤单、改单、条件单（下、改、撤）以及按 clOrdId、algoClOrdId 查单（对账用）。调用的方法与端点
// （okx-api@3.2.6 的 submitOrder / cancelOrder / amendOrder / cancelAlgoOrder / getOrderDetails，对应
// POST /api/v5/trade/order、cancel-order、amend-order、cancel-algos 与 GET /trade/order），2026-11-07 读 okx-api 的 dist/mjs/rest-client.js；
// 参数字段对照它的 types/rest/request/trade.d.ts（OrderRequest、AttachAlgoOrdRequest、AmendOrderRequest、OrderIdRequest、CancelAlgoOrderRequest）。
// 谁能调它：只有 OKX 场所（trade/venue.ts），场所只有网关能调（packages/execution 的依赖规则与 single-entrance.test.ts），
// execution 包的 single-entrance.test.ts 读源码守着「写接口的名字只在这一个文件里」。
// 签名客户端复用账户那一份（account/rest.ts 的 makeRestClient），不另写签名；失败也经同一个脱敏函数，密钥不会进错误文字。
//
// 响应的三种结果（OKX 文档，官网文档页在云端读不到，下面来自 okx-api 的类型与记忆，**待核对**）：
//   - 成功：code '0'，data[0].sCode '0'；
//   - 被交易所明确拒绝：HTTP 回了 code 非 '0'（整批失败时 code '1'，原因在 data[0].sCode / sMsg），这张单肯定没下出去；
//   - 没有回话（超时、断网、响应读不懂）：不知道下没下出去 → unknown，由场所标「待核实」，不自动重发。

/** 下单参数（OKX 的字段名）。 */

/**
 * okx-api@3.2.6 的 postPrivate 会把每个 POST 请求体里的 tag 改成它作者的经纪商编号（util/BaseRestClient.js 的 postPrivate：
 * { ...params, tag: programId }，2026-11-07 读，实测假 OKX 收到的就是它）。我们的委托要带自己的 tag（KATANA_ORDER_TAG），
 * 外部下单检测（isOwnTag）靠它认「这是不是 KATANA 下的」；被改掉整个账户的单都会被标成外部下单。
 * 所以这里换成不改 tag 的写法：同样签名、同样发出，只是不覆盖 tag。_call 是 okx-api 的私有方法，版本写死（3.2.6），升级时 okx/trade 的测试会红。
 */
class KatanaRestClient extends RestClient {
  override postPrivate(endpoint: string, params?: unknown): Promise<never> {
    return (this as unknown as { _call: (...args: unknown[]) => Promise<never> })._call('POST', endpoint, params, false)
  }
}

export type OkxPlaceParams = {
  instId: string
  tdMode: 'cash' | 'cross' | 'isolated'
  /** 台账里有的单才带；急停、没连着时的平仓直接发，台账靠回报认。 */
  clOrdId?: string
  tag: string
  side: 'buy' | 'sell'
  posSide?: 'long' | 'short'
  ordType: 'market' | 'limit' | 'post_only' | 'fok' | 'ioc'
  sz: string
  px?: string
  reduceOnly?: boolean
  /** 现货市价单按基础币下数量（默认是计价币）。 */
  tgtCcy?: 'base_ccy'
  attachAlgoOrds?: OkxAttachAlgo[]
}

/**
 * 随单挂的止盈止损：触发后市价（ordPx = -1，ADR 里定的，OKX 文档「-1 表示市价」，待核对）。止盈、止损放在同一项里（OKX 把它挂成一对 OCO），
 * 故意没有 sz：OKX 文档里 attachAlgoOrds[].sz 只给「分批止盈」用、总和要等于原委托量（2026-11-25 读自 OKX API v5 Place order 一节），
 * 带了就把保护数量钉死在原委托量上，部分成交撤剩余后比持仓大（#2332）。
 */
export type OkxTriggerPxType = 'last' | 'mark' | 'index'

/**
 * 触发价类型 tpTriggerPxType / slTriggerPxType：last、index、mark，不给是 last（2026-12-18 经 Context7 读 OKX API v5 文档 Place order 的 attachAlgoOrds 一节，
 * /websites/okx_docs-v5_en）。只在选了非 last 时才带，不给就是交易所默认。
 */
export type OkxAttachAlgo = {
  attachAlgoClOrdId: string
  tpTriggerPx?: string
  tpOrdPx?: '-1'
  tpTriggerPxType?: OkxTriggerPxType
  slTriggerPx?: string
  slOrdPx?: string
  slTriggerPxType?: OkxTriggerPxType
}

/**
 * 改随单挂的那一对止盈止损（POST /api/v5/trade/amend-order 的 attachAlgoOrds，2026-12-18 经 Context7 读 OKX API v5 文档 Amend order 一节）：
 * 按 attachAlgoClOrdId 认是哪一对；newTpTriggerPx / newSlTriggerPx 给价是加或改那一边，给 0 是删那一边；触发后市价（OrdPx -1）；
 * 永续加一边时触发价类型必填（newTpTriggerPxType / newSlTriggerPxType：last、index、mark，只适用 FUTURES / SWAP；同一节文档，2026-12-18 读）。下单时没带 attachAlgoOrds 的单不能这样改（错误码 51538），
 * 那种由网关代管（gateway.ts 的 setBrackets）。
 */
export type OkxAmendAttachAlgo = {
  attachAlgoClOrdId?: string
  /** 不是我们挂的没有客户端号，用交易所的。 */
  attachAlgoId?: string
  newTpTriggerPx?: string
  newTpOrdPx?: string
  newTpTriggerPxType?: OkxTriggerPxType
  newSlTriggerPx?: string
  newSlOrdPx?: string
  newSlTriggerPxType?: OkxTriggerPxType
}

/**
 * 条件单（#1702）：POST /api/v5/trade/order-algo，ordType 'trigger'（计划委托）：最新价到 triggerPx 就按 orderPx 下单，
 * orderPx 是 '-1' 触发后市价（止损），是价格触发后限价（止损限价）。字段名对照 okx-api 的 AlgoOrderRequest（2026-11-08 读其类型定义）；
 * 官方文档页在云端读不到，NautilusTrader 的 OKX 适配器文档只写了「支持条件单」没有字段，字段含义与 '-1' 为市价都来自 okx-api 类型与记忆，**待核对**。
 * 触发后 OKX 生成一张普通单，带着这里给的 algoClOrdId（orders 频道推送里的 algoClOrdId，待核对），成交靠它认领回台账里这张条件单。
 */
export type OkxAlgoParams = {
  instId: string
  tdMode: 'cash' | 'cross' | 'isolated'
  algoClOrdId: string
  tag: string
  side: 'buy' | 'sell'
  posSide?: 'long' | 'short'
  ordType: 'trigger'
  sz: string
  triggerPx: string
  triggerPxType?: OkxTriggerPxType
  orderPx: string
  reduceOnly?: boolean
  tgtCcy?: 'base_ccy' | 'quote_ccy'
}

/**
 * 单独挂的止盈止损：POST /api/v5/trade/order-algo，ordType 'oco'（One-cancels-the-other order，两边二选一）、'conditional'（One-way stop order，
 * 只有一边）；tpOrdPx、slOrdPx 是 '-1' 触发后市价（OKX API v5 文档 Place algo order 一节，2026-12-26 读）。现货按基础币下单，永续净仓只减仓。
 */
export type OkxTpSlParams = Pick<OkxAlgoParams, 'instId' | 'algoClOrdId' | 'tag' | 'side' | 'sz'> &
  Omit<OkxAttachAlgo, 'attachAlgoClOrdId'> & { ordType: 'oco' | 'conditional' } & (
    | { tdMode: 'cash'; tgtCcy: 'base_ccy' }
    | { tdMode: 'isolated' | 'cross'; reduceOnly: true }
  )

type NativeParams<T extends SliceMethod> = T extends { kind: 'twap' | 'smart_iceberg' | 'chase' }
  ? Omit<T, 'kind'> & { ordType: T['kind'] }
  : never

export type OkxSliceParams = Pick<
  OkxAlgoParams,
  'instId' | 'tdMode' | 'algoClOrdId' | 'tag' | 'side' | 'posSide' | 'reduceOnly' | 'sz'
> &
  NativeParams<SliceMethod>

type AlgoRef = { algoId: string } | { algoClOrdId: string }

export function algoRef(algoId: string | null | undefined, algoClOrdId: string): AlgoRef {
  return algoId ? { algoId } : { algoClOrdId }
}

export type OkxAlgoAck = { algoId: string; algoClOrdId: string }

/** 按 algoClOrdId 查到的条件单（GET /trade/order-algo，对账用；state 取值 live、pause、partially_effective、effective、canceled、order_failed、partially_failed，来自 okx-api 的 AlgoOrderState）。 */
export type OkxAlgoRaw = {
  sz?: string
  /** 止损触发后的委托价，'-1' 是市价。 */
  slOrdPx?: string
  triggerPx?: string
  orderPx?: string
  tpTriggerPx?: string
  slTriggerPx?: string
  tpTriggerPxType?: string
  slTriggerPxType?: string
  algoId: string
  algoClOrdId: string
  state: string
  instId: string
  actualSz?: string
  actualPx?: string
  /**
   * 触发的是止盈（tp）还是止损（sl）：OKX v5 文档 REST 字段表（order-algo）写着 "Actual trigger side, tp: take profit sl: stop loss"（2026-11-25 读）。
   * 真实响应里随单挂的止盈止损触发后是否带它、没触发时是不是空串，待模拟盘核对。
   */
  actualSide?: string
  /** 触发以后生成的普通委托（OKX v5 GET /trade/order-algo 的 ordIdList）。 */
  ordIdList?: string[]
}

export type OkxAck = { ordId: string; clOrdId: string }

export type OkxTradeRest = {
  submit(params: OkxPlaceParams): Promise<TradeOutcome<OkxAck>>
  /** 我们下的单按 clOrdId，别的程序下的按 ordId。 */
  cancel(params: { instId: string } & ({ clOrdId: string } | { ordId: string })): Promise<TradeOutcome<OkxAck>>
  amend(
    params: {
      instId: string
      newSz?: string
      newPx?: string
      attachAlgoOrds?: OkxAmendAttachAlgo[]
    } & ({ clOrdId: string } | { ordId: string }),
  ): Promise<TradeOutcome<OkxAck>>
  /** 撤算法单（随单挂的止盈止损）：用 algoId，没有就用我们给的 attachAlgoClOrdId。 */
  cancelAlgo(params: {
    instId: string
    algoId?: string
    algoClOrdId?: string
  }): Promise<TradeOutcome<{ algoId: string }>>
  /** 下条件单、止盈止损或原生算法父单。 */
  submitAlgo(params: OkxAlgoParams | OkxTpSlParams | OkxSliceParams): Promise<TradeOutcome<OkxAlgoAck>>
  /** 改条件单的触发价、委托价（POST /trade/amend-algos；对 trigger 单是否可用待核对）。 */
  amendAlgo(
    params: Omit<OkxAmendAttachAlgo, 'attachAlgoId' | 'attachAlgoClOrdId'> & {
      instId: string
      algoClOrdId: string
      newTriggerPx?: string
      newOrdPx?: string
      newSz?: string
    },
  ): Promise<TradeOutcome<OkxAlgoAck>>
  /**
   * 按算法单号或客户端号查算法单；查不到是 null。对账用。
   * options.timeoutMs 只管这一次查询（不给就是通用的 DEFAULT_TIMEOUT_MS）；okx-api 的客户端不能按单次请求改超时，所以另用一个只超时不同的客户端发。
   */
  algoOrder(params: AlgoRef, options?: { timeoutMs?: number }): Promise<TradeOutcome<OkxAlgoRaw | null>>
  /** 按 clOrdId（别的程序下的按 ordId）查单；交易所说没有这张单（51603）是 null。对账用。 */
  order(
    params: { instId: string } & ({ clOrdId: string } | { ordId: string }),
  ): Promise<TradeOutcome<OkxOrderRaw | null>>
}

/** 交易所说「没有这张单」的错误码（OKX 错误码表 51603 Order does not exist，待核对）。 */
export const ORDER_NOT_FOUND = '51603'

type Body = { code?: unknown; msg?: unknown; data?: unknown }
// axios 的原始错误（没拿到响应）也有字符串的 code（ECONNRESET…），不能当成交易所的回答：交易所的回答带 msg 与 data，axios 的错误对象带 isAxiosError
const isBody = (value: unknown): value is Body =>
  typeof value === 'object' && value !== null && 'code' in value && 'msg' in value && !('isAxiosError' in value)

export function createOkxTradeRest(options: OkxPrivateRestOptions): OkxTradeRest {
  const { credentials } = options
  const client = new KatanaRestClient(...restClientArgs(options))
  // 按超时分开的客户端（只有 algoOrder 的单次超时用）：同样的签名、请求头、代理，只有 timeout 不同；按数值缓存，数值只有一两种
  const clientsByTimeout = new Map<number, KatanaRestClient>()
  const clientFor = (timeoutMs: number | undefined): KatanaRestClient => {
    if (timeoutMs === undefined) return client
    let found = clientsByTimeout.get(timeoutMs)
    if (!found) {
      found = new KatanaRestClient(...restClientArgs({ ...options, timeoutMs }))
      clientsByTimeout.set(timeoutMs, found)
    }
    return found
  }

  /** okx-api 抛出的东西换成三种结果之一；原始错误对象（带请求头里的密钥）不往外传。 */
  function classify(error: unknown, credentials: OkxCredentials): TradeOutcome<never> {
    if (isBody(error) && typeof error.code === 'string' && error.code !== '0') {
      const first = Array.isArray(error.data)
        ? (error.data[0] as { sCode?: unknown; sMsg?: unknown } | undefined)
        : undefined
      const code =
        typeof first?.sCode === 'string' && first.sCode !== '' && first.sCode !== '0' ? first.sCode : error.code
      const text =
        typeof first?.sMsg === 'string' && first.sMsg !== ''
          ? first.sMsg
          : typeof error.msg === 'string'
            ? error.msg
            : ''
      return { kind: 'rejected', code, message: redact(text, credentials) }
    }
    return { kind: 'unknown', message: sanitizeFailure(error, credentials).message }
  }

  /** 响应成功但这一项的 sCode 不是 0：也是被拒（下单、撤单、改单的结果逐项带 sCode）。 */
  function judge<T extends { sCode?: string; sMsg?: string }>(rows: T[]): TradeOutcome<T> {
    const first = rows[0]
    if (!first) return { kind: 'unknown', message: 'OKX 没有返回结果' }
    if (first.sCode !== undefined && first.sCode !== '0')
      return { kind: 'rejected', code: first.sCode, message: redact(first.sMsg ?? '', credentials) }
    return { kind: 'ok', data: first }
  }

  // 下单、撤单、查单只记账，不排队
  const pace = createRatePacer(OKX_RULES[options.env], {
    isLimited: (error) => {
      const outcome = classify(error, credentials)
      return outcome.kind === 'rejected' && isRateLimited(outcome.code)
    },
    onMismatch: options.onRateMismatch,
  })
  const count = <T>(
    route: `GET /api/v5/${OkxRead}` | `POST /api/v5/${OkxWrite}`,
    params: { instId?: string },
    call: () => Promise<T>,
  ) => pace(route, call, { urgent: true, instrument: params.instId })

  const run = async <T extends { sCode?: string; sMsg?: string }>(
    path: OkxWrite,
    params: { instId?: string },
    call: () => Promise<T[]>,
  ): Promise<TradeOutcome<T>> => {
    try {
      return judge(await count(`POST /api/v5/${path}`, params, call))
    } catch (error) {
      return classify(error, credentials)
    }
  }

  return {
    submit: (params) =>
      run(
        'trade/order',
        params,
        () => client.submitOrder(params as never) as unknown as Promise<(OkxAck & { sCode: string; sMsg: string })[]>,
      ),
    cancel: (params) =>
      run(
        'trade/cancel-order',
        params,
        () => client.cancelOrder(params as never) as unknown as Promise<(OkxAck & { sCode: string; sMsg: string })[]>,
      ),
    amend: (params) =>
      run(
        'trade/amend-order',
        params,
        () => client.amendOrder(params as never) as unknown as Promise<(OkxAck & { sCode: string; sMsg: string })[]>,
      ),
    cancelAlgo: (params) =>
      run(
        'trade/cancel-algos',
        params,
        () =>
          client.cancelAlgoOrder([params] as never) as unknown as Promise<
            { algoId: string; sCode: string; sMsg: string }[]
          >,
      ),
    submitAlgo: (params) =>
      run(
        'trade/order-algo',
        params,
        () =>
          client.placeAlgoOrder(params as never) as unknown as Promise<
            (OkxAlgoAck & { sCode: string; sMsg: string })[]
          >,
      ),
    amendAlgo: (params) =>
      run(
        'trade/amend-algos',
        params,
        () =>
          client.amendAlgoOrder(params as never) as unknown as Promise<
            (OkxAlgoAck & { sCode: string; sMsg: string })[]
          >,
      ),
    algoOrder: async (params, callOptions) => {
      try {
        const rows = (await count('GET /api/v5/trade/order-algo', {}, () =>
          clientFor(callOptions?.timeoutMs).getAlgoOrderDetails(params as never),
        )) as unknown as OkxAlgoRaw[]
        return { kind: 'ok', data: rows[0] ?? null }
      } catch (error) {
        const outcome = classify(error, credentials)
        // 查不到：OKX 回空数组或「不存在」类的错误码（具体码待核对，51000 是参数错误也算上，留给下面的日志）
        if (outcome.kind === 'rejected' && outcome.code === ORDER_NOT_FOUND) return { kind: 'ok', data: null }
        return outcome
      }
    },
    order: async (params) => {
      try {
        const rows = (await count('GET /api/v5/trade/order', params, () =>
          client.getOrderDetails(params as never),
        )) as unknown as OkxOrderRaw[]
        return rows[0] ? { kind: 'ok', data: rows[0] } : { kind: 'ok', data: null }
      } catch (error) {
        const outcome = classify(error, credentials)
        if (outcome.kind === 'rejected' && outcome.code === ORDER_NOT_FOUND) return { kind: 'ok', data: null }
        return outcome
      }
    },
  }
}
