// SPDX-License-Identifier: AGPL-3.0-only
// 外部引擎（Nautilus，#409）在界面一侧：订阅本机服务的 engine.watch，记着最近的引擎视图；发停止并记着停止的结果。
// 不碰 React 与 DOM。引擎是它自己专用账户的网关（docs/architecture/trading/engines.md）：这里只读、只能叫它停，没有下单的入口。

import { t } from '@lingui/core/macro'
import {
  ENGINE_EXIT_FIELDS,
  ENGINE_LIMIT_FIELDS,
  type EngineExitField,
  type EngineLimitField,
  type EngineLimitValues,
  type EngineOwnLimits,
  type EngineLimitsInput,
  type EnginePlanLevelsInput,
  type EnginePlanLevelsResult,
  type EngineLimitsResult,
  type EnginePreviewInput,
  type EnginePreviewResult,
  type EngineVolumesResult,
  ENGINE_CLAIM_OPS,
  ENGINE_INSTANCE_OPS,
  engineFresh,
  type EngineBacktestInput,
  type EngineBacktestOutcome,
  stopReason,
  type EngineCatalogResult,
  type EngineCreateInput,
  type EngineCreateResult,
  type EngineClaimCommand,
  type EngineClaimPosition,
  type EngineInstanceCommand,
  type EngineInstanceResult,
  type EngineLimitGap,
  type EngineLockRelease,
  type EngineExceptionResolve,
  type EngineDrawdownGateInput,
  type EngineDrawdownGateResult,
  type EngineSetParamsResult,
  type EngineStopResult,
  type EngineView,
} from '@katanaview/market/wire/engine'
import { joinHistory, type EngineHistory } from '@katanaview/market/wire/engine-history'
import { request } from '@katanaview/market/wire/remote'
import { WireError } from '@katanaview/market/wire/protocol'
import { type Link } from '@katanaview/market/wire/link'
import { serviceLink } from '../sources/service-sources'

/** 停止的进度：idle 没按过；pending 等回执；ok 引擎确认停了；failed 没确认（桥不在、超时、引擎说失败）。 */
export type EngineStopState =
  | { status: 'idle' }
  | { status: 'pending'; at: number }
  | { status: 'ok'; at: number }
  | { status: 'failed'; at: number; message: string }

export type EngineState = {
  /** 本机服务推来的引擎视图；服务没连上、还没推过是 null。 */
  view: EngineView | null
  /** view 为 null 或服务不提供引擎时的原因（「本机服务没有配外部引擎」「本机服务已断开」……）。 */
  message?: string
  /** 订阅失败的错误码：`unavailable` 是服务没配外部引擎，`disconnected` 是本机服务断了；其余与没出错都没有。界面分「没配」和「没连上」靠它，不靠 message 的文字。 */
  code?: string
  stop: EngineStopState
}

export type EngineStore = {
  get(): EngineState
  /** 第一个订阅者进来时开通道，最后一个走了就关。 */
  subscribe(listener: () => void): () => void
  /**
   * 叫引擎停。没连着引擎也发：服务回失败，结果照样记下，界面写「引擎未确认停止」。
   * reason 是停止原因（#708，可不填），引擎记进它的干预日志；去掉首尾空白后是空的就不带。
   */
  stop(reason?: string): Promise<EngineStopResult>
  /** 重试：关掉再重开对服务的订阅，立刻拿一份服务眼下的引擎视图（服务自己按退避重连引擎桥，这里不替它连）。 */
  retry(): void
  /**
   * 实例的暂停、只停开仓、恢复、停止（#1478，ADR 0042）。结果不记进 stop 的状态（那条只管整台停止和交易锁的牌子）：调用方自己读返回值。
   * reason 同 stop：去空白，空的不带。
   */
  instance(command: EngineInstanceCommand, id: string, reason?: string): Promise<EngineStopResult>
  /** 解锁一把锁（token 是人看到的那一版）。回执的原话原样带回。 */
  release(input: EngineLockRelease): Promise<EngineStopResult>
  resolve(input: EngineExceptionResolve): Promise<EngineStopResult>
  /** 改账户回撤闸；放宽没确认时引擎回拒并带 loosens。现值以快照为准。 */
  setDrawdownGate(input: EngineDrawdownGateInput): Promise<EngineDrawdownGateResult>
  /** 回答认不出来源的仓（k-atana #3848）；positions 是用户看到的那一份。 */
  claim(command: EngineClaimCommand, id: string, positions: readonly EngineClaimPosition[]): Promise<EngineStopResult>
  /** 改参数。服务先查「在暂停」与参数 schema，不过就不转发，回 `error`（not_paused / invalid_params）和说明。 */
  setParams(id: string, params: Record<string, unknown>): Promise<EngineSetParamsResult>
  /** 挂策略的表单数据：引擎能挂哪些策略、参数 schema、账户与品种。 */
  catalog(): Promise<EngineCatalogResult>
  /** 启动前回测：跑完回一次；返回取消函数。 */
  backtest(input: EngineBacktestInput, done: (outcome: EngineBacktestOutcome) => void): () => void
  /** 读回测记录：不给 run 回 `{ runs }`，给了回那一次的结果包；grid 读参数扫描。回一次，返回取消函数。 */
  backtestRead(run: string | undefined, done: (outcome: EngineBacktestOutcome) => void, grid?: boolean): () => void
  /** 挂策略：服务先查（不过回 invalid 与按字段的原因），过了转给引擎；引擎在运行中的节点上登记启动（不重建、别的实例的挂单不动），新实例几秒内出现在帧里。 */
  create(input: EngineCreateInput): Promise<EngineCreateResult>
  /** 运行记录（时间带）：服务记的 [from, to] 里的状态变化。取不到抛 WireError。 */
  history(from: number, to: number): Promise<EngineHistory>
  /** 启动前预估：引擎算，界面原样显示。 */
  preview(input: EnginePreviewInput): Promise<EnginePreviewResult>
  /** 能交易的品种按 24 小时成交额从大到小（引擎给的）。 */
  volumes(): Promise<EngineVolumesResult>
  /** 改实例自己的单笔与持仓名义上限；放宽没确认时引擎回拒并带 loosens。现值以快照为准。 */
  setLimits(id: string, input: EngineLimitsInput): Promise<EngineLimitsResult>
  /** 改计划持仓的止损、止盈价；放宽没确认时引擎回拒并带 loosens。现值以快照为准。 */
  setPlanLevels(id: string, input: EnginePlanLevelsInput): Promise<EnginePlanLevelsResult>
  /** 冷却到了的放宽再确认一次；取消还在等的放宽。 */
  confirmLimits(id: string, fields: EngineLimitField[], expected: EngineLimitValues): Promise<EngineLimitsResult>
  cancelLimits(id: string, fields: EngineLimitField[]): Promise<EngineLimitsResult>
}

const INITIAL: EngineState = { view: null, stop: { status: 'idle' } }

const asStopResult = (body: unknown): EngineStopResult => {
  const value = body as { ok?: unknown; message?: unknown } | null
  if (value && value.ok === true) return { ok: true }
  const message = value && typeof value.message === 'string' ? value.message : t`引擎没有说原因`
  return { ok: false, message }
}

/** 指令发出去了，没等到引擎回执：不等于没做成。 */
const notAnswered = (body: unknown) => (body as { unanswered?: unknown } | null)?.unanswered === true
/** 前一次操作还在等回执，这一次服务没有发给引擎。 */
const notSent = (body: unknown) => {
  const value = body as { busy?: unknown; error?: unknown } | null
  return value?.busy === true || value?.error === 'busy'
}
const stillBusy = () => ({ ok: false as const, message: t`上一次操作还在等引擎答复，这次没有发出去，请稍后再试。` })
const maybeDone = () => ({
  ok: false as const,
  message: t`引擎没在时限内答复，可能已经改了，以上面显示的为准。`,
})

const INSTANCE_OP = Object.fromEntries(
  Object.entries(ENGINE_INSTANCE_OPS).map(([op, command]) => [command, op]),
) as Record<EngineInstanceCommand, keyof typeof ENGINE_INSTANCE_OPS>

/** 实例跑的策略版本在库里已经换掉了。 */
export const oldCodeNotice = (): string => t`这个实例跑的是旧版代码。重启引擎后会用新版。改参数前请先重启。`
const CLAIM_OP = Object.fromEntries(Object.entries(ENGINE_CLAIM_OPS).map(([op, command]) => [command, op])) as Record<
  EngineClaimCommand,
  keyof typeof ENGINE_CLAIM_OPS
>

const asSetParamsResult = (body: unknown): EngineSetParamsResult => {
  const value = body as { ok?: unknown; message?: unknown; error?: unknown } | null
  if (value && value.ok === true) return { ok: true }
  const message = value && typeof value.message === 'string' ? value.message : t`引擎没有说原因`
  if (value && value.error === 'old_code') return { ok: false, error: 'old_code', message: oldCodeNotice() }
  if (value && (value.error === 'not_paused' || value.error === 'invalid_params'))
    return { ok: false, error: value.error, message }
  return { ok: false, message }
}

const asCreateResult = (body: unknown): EngineCreateResult => {
  const value = body as {
    ok?: unknown
    id?: unknown
    message?: unknown
    error?: unknown
    fields?: unknown
    paused?: unknown
    pauseMessage?: unknown
    applied?: unknown
  } | null
  if (value && value.ok === true && typeof value.id === 'string') {
    return { ok: true, id: value.id }
  }
  const message = value && typeof value.message === 'string' ? value.message : t`引擎没有说原因`
  const fields =
    value && typeof value.fields === 'object' && value.fields !== null
      ? Object.fromEntries(
          Object.entries(value.fields as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
      : undefined
  if (value?.error === 'invalid') return { ok: false, error: 'invalid', message, fields }
  if (value?.error === 'unanswered') return { ok: false, error: 'unanswered', message }
  if (value?.error === 'limits_unsaved') return { ok: false, error: 'limits_unsaved', message }
  const missing = Array.isArray((value as { missing?: unknown } | null)?.missing)
    ? ENGINE_EXIT_FIELDS.filter((field) => (value as { missing: unknown[] }).missing.includes(field))
    : []
  const lacking = missing.length > 0 ? { missing } : {}
  if (value?.error === 'limits_unsupported') return { ok: false, error: 'limits_unsupported', message, ...lacking }
  if (value?.error === 'limits_not_applied' && typeof value.id === 'string') {
    const raw = value.applied as Record<string, unknown> | null | undefined
    const applied: EngineOwnLimits | null = raw
      ? {
          ...Object.fromEntries(
            ENGINE_EXIT_FIELDS.flatMap((field: EngineExitField) => {
              const got = raw[field]
              return typeof got === 'string' || got === null ? [[field, got]] : []
            }),
          ),
          maxNotional: typeof raw.maxNotional === 'string' ? raw.maxNotional : null,
          maxPositionNotional: typeof raw.maxPositionNotional === 'string' ? raw.maxPositionNotional : null,
          drawdownStop: typeof raw.drawdownStop === 'string' ? raw.drawdownStop : null,
        }
      : null
    return {
      ok: false,
      error: 'limits_not_applied',
      message,
      id: value.id,
      paused: value.paused === true,
      applied,
      ...lacking,
    }
  }
  return { ok: false, message }
}

function gapFieldName(field: EngineLimitField): string {
  switch (field) {
    case 'maxNotional':
      return t`单笔名义上限`
    case 'maxPositionNotional':
      return t`最大仓位（金额）`
    case 'drawdownStop':
      return t`回撤线`
    case 'maxConsecutiveLosses':
      return t`连亏几笔后暂停`
    case 'lossPauseMinutes':
      return t`连亏暂停分钟数`
    case 'maxHoldMinutes':
      return t`最长持仓分钟数`
    case 'takeProfitSteps':
      return t`分批止盈`
    case 'volumeTop':
      return t`按成交额挑品种`
  }
}

/** 启动时要求的一项限额差在哪：「单笔名义上限没设上（要 500）」。 */
export const limitGapText = ({ field, required, actual }: EngineLimitGap) => {
  const name = gapFieldName(field)
  return actual === null ? t`${name}没设上（要 ${required}）` : t`${name}是 ${actual}，比要求的 ${required} 松`
}
/** 不让恢复的原因：缺哪几项、去哪补。 */
const limitsMissing = (missing: readonly EngineLimitGap[]) => {
  const items = missing.map(limitGapText).join('; ')
  return t`${items}。先点「限额」补齐再恢复`
}

const asLimitsResult = (body: unknown): EngineLimitsResult => {
  const value = body as { ok?: unknown; message?: unknown; loosens?: unknown } | null
  const message = value && typeof value.message === 'string' ? value.message : undefined
  if (value && value.ok === true) return message ? { ok: true, message } : { ok: true }
  const loosens = Array.isArray(value?.loosens)
    ? ENGINE_LIMIT_FIELDS.filter((field) => (value.loosens as unknown[]).includes(field))
    : []
  return { ok: false, message: message ?? t`引擎没有说原因`, ...(loosens.length > 0 ? { loosens } : {}) }
}

const failure = (error: unknown) => ({
  ok: false as const,
  message: error instanceof WireError ? error.message : String(error),
})

/** 只回一次结果的通道：拿到就关；返回的函数取消它，取消后不再回调。 */
function once(
  open: (handlers: Parameters<Link['open']>[2]) => { close(): void },
  empty: string,
  done: (outcome: EngineBacktestOutcome) => void,
): () => void {
  let settled = false
  const settle = (outcome: EngineBacktestOutcome) => {
    if (settled) return
    settled = true
    channel.close()
    done(outcome)
  }
  const channel = open({
    data: (body) => {
      const outcome = (Array.isArray(body) ? body.at(-1) : body) as EngineBacktestOutcome | undefined
      if (outcome) settle(outcome)
    },
    status: () => {},
    done: () => settle({ ok: false, message: empty }),
    error: (error) => settle({ ok: false, message: error.message }),
  })
  return () => {
    settled = true
    channel.close()
  }
}

export function createEngineStore(link: Link, now: () => number = Date.now): EngineStore {
  let state: EngineState = INITIAL
  const listeners = new Set<() => void>()
  let channel: { close(): void } | null = null
  let stopState: (() => void) | null = null

  const publish = (next: EngineState) => {
    state = next
    for (const listener of listeners) listener()
  }

  const open = () => {
    if (channel || link.state() !== 'up') return
    const mine = link.open(
      'engine.watch',
      {},
      {
        data: (body) => {
          const view = (Array.isArray(body) ? body.at(-1) : body) as EngineView | undefined
          if (view) publish({ view, stop: state.stop })
        },
        status: () => {},
        done: () => {
          if (channel === mine) channel = null
        },
        error: (error) => {
          if (channel !== mine) return
          channel = null
          // 断线：保留最后一帧（界面按新鲜度标过时），写明原因；服务不提供引擎：没有视图。
          publish({
            view: error.code === 'disconnected' ? state.view : null,
            message: error.message,
            code: error.code,
            stop: state.stop,
          })
        },
      },
    )
    channel = mine
  }

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        link.wake?.()
        stopState = link.onState((linkState) => {
          if (linkState === 'up') open()
        })
        open()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          stopState?.()
          stopState = null
          channel?.close()
          channel = null
        }
      }
    },
    retry() {
      if (listeners.size === 0) return
      const old = channel
      channel = null
      old?.close()
      link.wake?.()
      open()
    },
    async instance(command, id, reason) {
      const trimmed = stopReason(reason)
      try {
        const [body] = await request(link, INSTANCE_OP[command], trimmed ? { id, reason: trimmed } : { id })
        const refused = body as Extract<EngineInstanceResult, { error: string }> | null
        if (refused?.error === 'limits_missing') return { ok: false, message: limitsMissing(refused.missing) }
        if (refused?.error === 'limits_unreadable')
          return { ok: false, message: t`额度档案读不出来，不知道它启动时要求的限额。先修好或移走本机的额度档案再恢复` }
        if (notSent(body)) return stillBusy()
        const result = asStopResult(body)
        return !result.ok && notAnswered(body) ? { ...result, unanswered: true } : result
      } catch (error) {
        // 和本机服务断了：指令可能已经转给引擎。
        return { ...failure(error), unanswered: true }
      }
    },
    async setDrawdownGate(input) {
      try {
        const [body] = await request(link, 'engine.drawdownGate.set', input)
        const value = body as { ok?: unknown; message?: unknown; loosens?: unknown; error?: unknown } | null
        // 同解锁：服务的拒绝是给日志看的英文，换成界面同一句话。
        if (value?.error === 'trading_locked') return { ok: false, message: t`先解开顶栏的交易锁` }
        if (notSent(body)) return stillBusy()
        if (value?.error === 'unanswered')
          return { ok: false, error: 'unanswered', message: t`引擎没在时限内答复，可能已经改了。` }
        const ok = value?.ok === true
        const message = typeof value?.message === 'string' ? value.message : ok ? undefined : t`引擎没有说原因`
        const loosens = Array.isArray(value?.loosens) ? value.loosens.filter((item) => typeof item === 'string') : []
        return { ok, ...(message ? { message } : {}), ...(loosens.length > 0 ? { loosens } : {}) }
      } catch (error) {
        return failure(error)
      }
    },
    async release(input) {
      try {
        const [body] = await request(link, 'engine.lock.release', input)
        // 服务的兜底拒绝是给日志看的英文，换成界面同一句话。
        if ((body as { error?: unknown } | null)?.error === 'trading_locked')
          return { ok: false, message: t`先解开顶栏的交易锁` }
        if (notSent(body)) return stillBusy()
        if (notAnswered(body)) return maybeDone()
        return asStopResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async resolve(input) {
      try {
        const [body] = await request(link, 'engine.exception.resolve', input)
        if ((body as { error?: unknown } | null)?.error === 'trading_locked')
          return { ok: false, message: t`先解开顶栏的交易锁` }
        if (notSent(body)) return stillBusy()
        if (notAnswered(body)) return maybeDone()
        const result = asStopResult(body)
        // 关掉后引擎说放开了什么，原样给界面。
        const said = (body as { message?: unknown } | null)?.message
        return result.ok && typeof said === 'string' ? { ok: true, message: said } : result
      } catch (error) {
        return failure(error)
      }
    },
    async claim(command, id, positions) {
      try {
        const [body] = await request(link, CLAIM_OP[command], { id, positions: [...positions] })
        return asStopResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async setParams(id, params) {
      try {
        const [body] = await request(link, 'engine.instance.setParams', { id, params })
        return asSetParamsResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    backtest: (input, done) =>
      once((handlers) => link.open('engine.backtest', input, handlers), t`回测没有给出结果`, done),
    backtestRead: (run, done, grid) =>
      once(
        (handlers) =>
          link.open(
            'engine.backtest.read',
            { ...(run === undefined ? {} : { run }), ...(grid ? { grid: true as const } : {}) },
            handlers,
          ),
        t`本机服务没有给出回测记录`,
        done,
      ),
    async catalog() {
      try {
        const [body] = await request(link, 'engine.catalog', {})
        const value = body as EngineCatalogResult | null
        return value && (value.ok === true || typeof value.message === 'string')
          ? value
          : { ok: false, message: t`引擎没有说原因` }
      } catch (error) {
        return failure(error)
      }
    },
    async create(input) {
      try {
        const [body] = await request(link, 'engine.instance.create', input)
        return asCreateResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async volumes() {
      try {
        const [body] = await request(link, 'engine.volumes', {})
        const value = body as EngineVolumesResult | null
        return value && (value.ok === true || typeof value.message === 'string')
          ? value
          : { ok: false, message: t`引擎没有说原因` }
      } catch (error) {
        return failure(error)
      }
    },
    async preview(input) {
      try {
        const [body] = await request(link, 'engine.preview', input)
        const value = body as EnginePreviewResult | null
        return value && (value.ok === true || typeof value.message === 'string')
          ? value
          : { ok: false, message: t`引擎没有说原因` }
      } catch (error) {
        return failure(error)
      }
    },
    async setPlanLevels(id, input) {
      try {
        const [body] = await request(link, 'engine.instance.setPlanLevels', { id, ...input })
        const value = body as Extract<EnginePlanLevelsResult, { ok: false }> | { ok: true; message?: string } | null
        if (value?.ok === true) return value
        // 服务的拒绝是给日志看的英文，换成界面同一句话。
        if (value?.error === 'trading_locked')
          return {
            ok: false,
            error: 'trading_locked',
            message: t`先解开顶栏的交易锁`,
            ...(value.outcome ? { outcome: value.outcome } : {}),
          }
        return value?.ok === false ? value : { ok: false, message: t`引擎没有说原因`, unanswered: true }
      } catch (error) {
        // 和服务断了：发没发到引擎不知道。
        return { ...failure(error), unanswered: true }
      }
    },
    async setLimits(id, input) {
      try {
        const [body] = await request(link, 'engine.instance.setLimits', { id, ...input })
        return asLimitsResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async history(from, to) {
      const ask = async (until: number) => {
        const [body] = await request(link, 'engine.history', { from, to: until })
        return body as EngineHistory
      }
      let all = await ask(to)
      // 服务一次只给一页，从新到旧接着问；中途换了引擎或账户就从头问。
      while (all.from > from) {
        const older = await ask(all.from - 1)
        all = older.source === all.source ? joinHistory(older, all) : await ask(to)
      }
      return all
    },
    async confirmLimits(id, fields, expected) {
      try {
        const [body] = await request(link, 'engine.instance.confirmLimits', { id, fields, expected })
        return asLimitsResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async cancelLimits(id, fields) {
      try {
        const [body] = await request(link, 'engine.instance.cancelLimits', { id, fields })
        return asLimitsResult(body)
      } catch (error) {
        return failure(error)
      }
    },
    async stop(reason) {
      publish({ ...state, stop: { status: 'pending', at: now() } })
      let result: EngineStopResult
      const trimmed = stopReason(reason)
      try {
        const [body] = await request(link, 'engine.stop', trimmed ? { reason: trimmed } : {})
        result = asStopResult(body)
      } catch (error) {
        result = { ok: false, message: error instanceof WireError ? error.message : String(error) }
        // 确知没有引擎（服务没配），或服务没连上、也从没见过引擎：没有可停的，不记成「未确认」。
        const noEngine =
          error instanceof WireError &&
          (error.code === 'unavailable' || (error.code === 'disconnected' && state.view === null))
        if (noEngine) {
          publish({ ...state, stop: { status: 'idle' } })
          return result
        }
      }
      publish({
        ...state,
        stop: result.ok ? { status: 'ok', at: now() } : { status: 'failed', at: now(), message: result.message },
      })
      return result
    },
  }
}

// ---- 给界面读的 ----

export type EngineLight = {
  led: 'off' | 'ok' | 'warn' | 'danger'
  text: string
  detail: string
  /** 服务给的原始说明（英文，如 `cannot reach the engine: connect ECONNREFUSED …`）：不直接给人看，面板放进可展开的「详情」。 */
  raw?: string
}

/** 引擎这盏灯：服务没有引擎 / 正在连 / 连着且新鲜 / 帧停了（过时）/ 引擎自己停了。 */
export function describeEngine(state: EngineState, at: number): EngineLight {
  const { view } = state
  if (!view) return { led: 'off', text: t`未连接`, detail: state.message ?? t`本机服务没有连上` }
  if (view.link === 'off') return { led: 'off', text: t`未配置`, detail: view.message ?? t`本机服务没有配外部引擎` }
  // 引擎还在说旧版桥协议：读不了它的帧，但停止照常发得出去；写明要升级，不写成通用的错误或空视图。
  if (view.protocolMismatch) {
    const { engine: theirs, required } = view.protocolMismatch
    return {
      led: 'danger',
      text: t`协议不匹配`,
      detail: t`引擎用的是桥协议 v${theirs}，需要升级到 v${required}（停止仍然有效）`,
    }
  }
  if (!view.snapshot) {
    // 桥连不上（服务正按退避重连）：说人话「引擎没在运行」，原始报错留给「详情」。
    if (view.link === 'connecting' && view.message)
      return {
        led: 'warn',
        text: t`引擎没在运行`,
        detail: t`先在本机启动引擎，本机服务会自己连上它`,
        raw: view.message,
      }
    return { led: 'warn', text: t`等引擎`, detail: view.message ?? t`正在连引擎桥 ${view.url}：引擎要先在本机跑起来` }
  }
  const fresh = engineFresh(view, at)
  // 引擎自己停了：桥跟着关是正常的，不算「没有回音」。
  if (view.snapshot.engine.state !== 'running') {
    const { halted } = view.snapshot.engine
    // 常驻节点停的是策略、桥接着报；停止记号在，重启也不交易，要人在本机解除（k-atana engine --resume）。
    if (fresh && halted)
      return { led: 'off', text: t`已停止`, detail: t`${halted}；确认后在本机跑 engine --resume 再重启节点` }
    return {
      led: 'off',
      text: t`已停止`,
      detail: fresh ? t`引擎节点停了` : t`引擎节点停了并已退出，下面是最后一帧`,
    }
  }
  if (!fresh)
    return {
      led: 'warn',
      text: t`没有回音`,
      detail: t`引擎桥断了，下面是最后一帧`,
      ...(view.message ? { raw: view.message } : {}),
    }
  const errors = view.snapshot.strategies.reduce((sum, strategy) => sum + strategy.errors.length, 0)
  const where = `${view.snapshot.engine.node} · ${view.snapshot.engine.venue}`
  return errors > 0
    ? { led: 'danger', text: t`运行中，有错误`, detail: t`策略报了 ${errors} 个错误` }
    : { led: 'ok', text: t`运行中`, detail: where }
}

/** 执行端的名字：标清楚来源，回放、模拟、实盘不混（AGENTS.md 底线）。认不得的原样写。 */
export function execName(exec: string): string {
  switch (exec) {
    case 'replay':
      return t`回放（本地价格，模拟撮合）`
    case 'sandbox':
      return t`模拟撮合（实时行情）`
    case 'okx-demo':
      return t`OKX 模拟盘`
    case 'okx-live':
      return t`OKX 实盘（真钱）`
    default:
      return exec
  }
}

// 应用里共用的那一个（主线程的服务链路）：有面板或顶栏的交易锁在看才开 engine.watch。
export const engine: EngineStore = createEngineStore(serviceLink.link)
