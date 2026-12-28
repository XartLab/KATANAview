// SPDX-License-Identifier: AGPL-3.0-only
import { createFakeReplayPort, createTestTrading, type TestTrading } from '@katanaview/execution/testing'
import { endReplay, setReplay } from '@katanaview/market/wire/remote'
import { createLedger, createMemoryPort, utcClock, type InstrumentInput, type Ledger } from '@katanaview/ledger'
import { T0 } from '@katanaview/ledger/testing'
import { currentReplay, subscribeReplay, type Replay } from '../connections/sources/replay'
import { clockParams } from '../connections/sources/service-sources'
import { tradingWire } from '../connections/service/test-service'
import type { OrderGuard } from './order-guard'
import { createExecutionClient, type ExecutionClient, type ExecutionHints, type ReplayAccountInput } from './client'

// 前端执行相关单测共用的环境（不是产品代码，只被 .test 文件引入，依赖规则 no-test-data-in-product 放行）：
// 服务一侧是内存里的交易主机（真网关、真台账，回放来源是测试自己放的逐笔成交），前端一侧是真的执行客户端和真的台账（镜像并进它），
// 中间是真帧、真校验的内存链路。命令都是异步的，改完用 settle() 等推送静下来再断言。

export const PERP = 'PERP@t'
export const START = T0 + 1000
export const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}

export type TradingEnvOptions = {
  paper?: Parameters<typeof createTestTrading>[0]['paper']
  specs?: Record<string, InstrumentInput>
  hints?: Partial<ExecutionHints>
  /** 图在回放时拦实时单的那一关（order-guard.ts）；不给就不拦。 */
  guard?: OrderGuard
  /** 服务的时钟（默认固定在 T0 后一天；待生效倒计时这类要和页面的 Date.now() 对上的传真时钟）。 */
  now?: () => number
}

export async function tradingEnv(options: TradingEnvOptions = {}) {
  const specs = options.specs ?? SPECS
  const fake = createFakeReplayPort()
  const service: TestTrading = await createTestTrading({
    ...(options.paper ? { paper: options.paper } : {}),
    replay: fake.port,
    specFor: (ref) => specs[ref] ?? null,
    now: options.now ?? (() => T0 + 24 * 3600_000),
    clock: utcClock,
  })
  // 服务可以被换掉（模拟重启换了一份库）：重连时取当前的
  const current = { service }
  const wire = tradingWire(() => current.service.host, {
    // 页面经 replay.set / replay.end 同步来的回放，测试来源跟着（followReplay 开着时才有）
    onReplay: (replay) => (replay ? fake.start(replay.session, replay.time) : fake.stop()),
  })
  const ledger: Ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
  })
  await ledger.ready
  const client: ExecutionClient = createExecutionClient({
    link: wire.link,
    ledger,
    hints: { specFor: (ref) => specs[ref] ?? null, fidelity: () => null, ...options.hints },
    ...(options.guard ? { guard: options.guard } : {}),
  })
  /** 等在路上的帧、服务一侧的台账落盘、推送都静下来。 */
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await wire.flush()
      await current.service.ledger.flush()
    }
  }
  const dispose = () => {
    client.dispose()
    current.service.close()
    ledger.close()
  }
  /** 开一次回放交易的账户（回放从 START 起）。 */
  const openReplay = async (input: Partial<ReplayAccountInput> = {}): Promise<string> => {
    fake.start(1, START)
    await settle()
    const opened = await client.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP, ...input })
    if (!opened.ok) throw new Error(opened.message)
    await settle()
    return opened.id!
  }
  /**
   * 页面把回放时钟同步给服务（service-sources.ts 的 syncReplay 做的事）：时钟变了就经同一条链路发 replay.set，退出发 replay.end。
   * 次序和命令一样先进先出，所以「先结束回放交易、再停回放」这类先后在这里和真的一样。返回取消。
   */
  const followReplay = () => {
    let sent: Replay | null = null
    return subscribeReplay(() => {
      const replay = currentReplay()
      if (sent && sent.session !== replay?.session) {
        const ended = sent.session
        sent = null
        void endReplay(wire.link, ended)
      }
      if (!replay) return
      sent = replay
      void setReplay(wire.link, clockParams(replay))
    })
  }
  /** 换一个全新的服务（新的库、新的 epoch）并重连。 */
  const restartService = async () => {
    const old = current.service
    current.service = await createTestTrading({
      ...(options.paper ? { paper: options.paper } : {}),
      replay: fake.port,
      specFor: (ref) => specs[ref] ?? null,
      now: options.now ?? (() => T0 + 24 * 3600_000),
      clock: utcClock,
    })
    wire.drop()
    wire.connect()
    old.close()
    await settle()
  }
  return { fake, service, wire, ledger, client, settle, dispose, openReplay, restartService, followReplay }
}

export type TradingEnv = Awaited<ReturnType<typeof tradingEnv>>
