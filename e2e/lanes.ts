// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道的控制接口（只在服务的开发 / 测试入口里有，packages/service/src/dev/lanes.ts）的客户端：
// 新建车道（自己的 token、手动拨的时钟）、拨时间、清理。在测试进程里跑（Node，没有 Origin），要管理 token。

export type Endpoint = { url: string; token: string }
/** agentToken：agent 角色的凭据（只有测试车道造得出，0029 第 3 节）。 */
export type Lane = { lane: string; token: string; agentToken: string; endpoint: Endpoint }

/** 数据体检的造数夹具（服务那头的 DataHealthFixture，形状照抄，测试进程不引服务的包）。 */
export type DataHealthFixture = {
  instrument: string
  from: number
  to: number
  daily?: Record<string, 'high-below' | 'low-above' | 'zero-price' | 'halted'>
  every?: 'high-below' | 'low-above' | 'zero-price' | 'halted'
  minute?: {
    from: number
    to: number
    days?: Record<string, { kind: 'thin'; keep: number } | { kind: 'halted' }>
    every?: { kind: 'thin'; keep: number } | { kind: 'halted' }
  }
  /** #2859：盖过模拟目录的简称与上市日、车道的每日存档（数据集编号 → 存了的日子）。 */
  name?: string
  listedOn?: string
  archive?: Record<string, string[]>
  /** 体检问来源时：日 K 回空 / 连不上；财务表回空、连不上，或换成这几期（造逾期披露、上市前）。 */
  sourceDaily?: 'empty' | 'down'
  sourceFinancials?: 'empty' | 'down' | { periodEnd: string; announceDate: string }[]
}

export type LaneClient = {
  /** barsOnly：这条车道的模拟行情只给 K 线（没有逐笔、盘口、盘口历史，能力声明如实写缺）。 */
  create(now: number, options?: { barsOnly?: boolean; fullMarket?: boolean }): Promise<Lane>
  /** 拨车道的时钟（等这条车道上的出站帧都写出去才回）。 */
  setTime(lane: Lane, now: number): Promise<void>
  /** 让这条车道的模拟数据集取不到（reason 是线上的原因码加一句话）；null 恢复。 */
  setDatasetFault(lane: Lane, reason: { code: string; text: string } | null): Promise<void>
  /** 模拟 A 股的行情时刻停在 at，造旧报价；null 恢复。 */
  setQuoteTime(lane: Lane, at: number | null): Promise<void>
  /** 把这条车道服务里的风控存储写成这段文本（测「风控设置读不出来」）。 */
  corruptRiskStorage(lane: Lane, text: string): Promise<void>
  /** 这条车道的收件箱收到一次仓库回补的结果（补了几段、跳过几个序列）。 */
  backfillReport(lane: Lane, report: { filled: number; skipped: number }): Promise<void>
  /** 往这条车道的本地仓库预置一个日线序列（来源是车道的模拟行情）并留一段缺口 [gapFrom, gapTo)（毫秒，UTC 日边界）。 */
  seedDataStatus(
    lane: Lane,
    fixture: { instrument: string; from: number; to: number; gapFrom: number; gapTo: number },
  ): Promise<void>
  /**
   * 往这条车道的本地仓库写一段模拟 A 股的日 K（与分钟 K），按夹具改坏几天（#2787 的数据体检；packages/service/src/dev/lane-data-health.ts）。
   * 区间是毫秒、UTC 日边界；改坏的日子写 'YYYY-MM-DD'。
   */
  seedDataHealth(lane: Lane, fixture: DataHealthFixture): Promise<void>
  /**
   * 往这条车道的限频夹具里压一串请求（#3002；packages/service/src/dev/lane-rate-limit.ts）：最小间隔 gapMs、上游每个耗 latencyMs，
   * fail 让假上游回 429 / 403 / 502 或超时（连续 3 次进冷却，冷却 coolMs）。这个口记在来源 sim 的日线与分钟线上。
   */
  pushRateLimit(
    lane: Lane,
    fixture: {
      requests: number
      gapMs: number
      latencyMs: number
      fail?: 'rate_limited' | 'refused' | 'upstream' | 'timeout'
      coolMs?: number
    },
  ): Promise<void>
  /**
   * 这条车道的模拟数据集按这组参数取时回这几行（null 撤掉）：A 股异动规则（#3038）的用例让板块成分、封板盘口随时间变
   * （模拟源的这两张表一天里不变；封板盘口要 data-engine 的原生模块）。
   */
  overrideDataset(lane: Lane, dataset: string, params: Record<string, unknown>, rows: unknown[] | null): Promise<void>
  remove(lane: Lane): Promise<void>
  /** 把一个扩展包目录装进服务的登记表（权限照清单确认），回包 id。 */
  installPack(lane: Lane, dir: string): Promise<string>
  /** 卸载扩展包。 */
  removePack(lane: Lane, id: string): Promise<void>
}

export function laneClient(url: string, admin: string): LaneClient {
  const control = async (path: string, init: RequestInit = {}) => {
    const reply = await fetch(`${url}/__test/lanes${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    })
    if (!reply.ok) throw new Error(`车道的控制接口回了 ${reply.status}（${init.method ?? 'GET'} ${path}）`)
    return (await reply.json()) as Record<string, unknown>
  }
  return {
    async create(now, options = {}) {
      const made = await control('', { method: 'POST', body: JSON.stringify({ now, ...options }) })
      const token = String(made.token)
      return { lane: String(made.lane), token, agentToken: String(made.agentToken), endpoint: { url, token } }
    },
    async setTime(lane, now) {
      await control(`/${lane.lane}/clock`, { method: 'POST', body: JSON.stringify({ now }) })
    },
    async setDatasetFault(lane, reason) {
      await control(`/${lane.lane}/dataset-fault`, { method: 'POST', body: JSON.stringify(reason ?? {}) })
    },
    async setQuoteTime(lane, at) {
      await control(`/${lane.lane}/quote-time`, { method: 'POST', body: JSON.stringify({ at }) })
    },
    async corruptRiskStorage(lane, text) {
      await control(`/${lane.lane}/risk-storage`, { method: 'POST', body: JSON.stringify({ text }) })
    },
    async backfillReport(lane, report) {
      await control(`/${lane.lane}/backfill-report`, { method: 'POST', body: JSON.stringify(report) })
    },
    async seedDataStatus(lane, fixture) {
      await control(`/${lane.lane}/data-status`, {
        method: 'POST',
        body: JSON.stringify({ schema: 'ohlcv-1d', ...fixture }),
      })
    },
    async seedDataHealth(lane, fixture) {
      await control(`/${lane.lane}/data-health`, { method: 'POST', body: JSON.stringify(fixture) })
    },
    async pushRateLimit(lane, fixture) {
      await control(`/${lane.lane}/rate-limit`, { method: 'POST', body: JSON.stringify(fixture) })
    },
    async overrideDataset(lane, dataset, params, rows) {
      await control(`/${lane.lane}/dataset-override`, {
        method: 'POST',
        body: JSON.stringify({ dataset, params, rows }),
      })
    },
    async remove(lane) {
      await control(`/${lane.lane}`, { method: 'DELETE' })
    },
    async installPack(lane, dir) {
      const reply = await fetch(`${url}/__test/lanes/${lane.lane}/packs`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dir }),
      })
      const body = (await reply.json()) as { id?: string; message?: string }
      if (!reply.ok || typeof body.id !== 'string')
        throw new Error(`装不上扩展包 ${dir}：${body.message ?? reply.status}`)
      return body.id
    },
    async removePack(lane, id) {
      await fetch(`${url}/__test/lanes/${lane.lane}/packs/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${admin}` },
      })
    },
  }
}
