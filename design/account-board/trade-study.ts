// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Bar } from '@katanaview/chart'
import { tickSizeOf } from '@katanaview/market/rules'
import { parseScript } from '../../src/analysis/script/definition'
import { OKX_SERVICE_SOURCE } from '../../src/connections/connect/okx-account'
import { HELLO_TIMEOUT_MS, SILENCE_MS } from '../../src/connections/service/service-link'
import { research, type BacktestResult } from '../../src/connections/sources/research'
import { serviceSources } from '../../src/connections/sources/service-sources'
import { TSMOM, tsmomScript } from '../../src/panels/backtest/tsmom'
import { tickText } from '../../src/panels/chart/indicators/strategy-overlay'

// current.tsx 已启动公共行情，首屏可能早于服务清单到达。沿用链路握手与失联时限。
async function waitForSources() {
  if (serviceSources.received()) return
  await new Promise<void>((resolve, reject) => {
    const stop = serviceSources.subscribe(() => {
      if (!serviceSources.received()) return
      clearTimeout(timer)
      stop()
      resolve()
    })
    const timer = setTimeout(() => {
      stop()
      reject(new Error(t`未收到本机服务的行情源清单`))
    }, HELLO_TIMEOUT_MS)
  })
}

export async function loadTradeStudy(): Promise<{ bars: Bar[]; result: BacktestResult }> {
  await waitForSources()
  const source = serviceSources.get(OKX_SERVICE_SOURCE)
  if (source?.state !== 'ready') throw new Error(t`OKX 公共行情不可用`)
  const { instruments } = await source.directory()
  const instrument = instruments.find((item) => item.ref === TSMOM.symbol)
  if (!instrument) throw new Error(t`OKX 目录中没有 BTC/USDT 永续合约`)

  // 取最近两小时的已收盘分钟柱。图表和本机撮合共用这一段，成交下标可直接定位原始 K 线。
  const signal = AbortSignal.timeout(SILENCE_MS)
  const end = Math.floor(source.now() / 60_000) * 60_000 - 1
  const bars = await source.feed().getBars({ symbol: instrument.ref, interval: 'M1', end, limit: 120, signal })
  if (bars.length < TSMOM.params.vol_window + 2) throw new Error(t`分钟行情不足，无法完成动量预热和下一根撮合`)
  const parsed = parseScript(tsmomScript(Number(TSMOM.params.capital), instrument))
  if (!parsed.ok) throw new Error(parsed.problems.join(' '))
  const { source: script, strategy, outputs } = parsed.definition
  if (!strategy) throw new Error(t`时间序列动量缺少策略声明`)
  const reply = await research.backtest(
    {
      source: script,
      slots: outputs.length,
      inputs: [],
      bars,
      strategy,
      tickSize: tickText(tickSizeOf(instrument)),
      qtyStep: '0', // 与图表 StrategyOverlay 一致，动量脚本已按目录步长取整。
    },
    signal,
  )
  if (!reply.ok) throw new Error(reply.message || t`本机回测服务未连接`)
  if (reply.value.equity.length !== bars.length) throw new Error(t`回测权益与行情根数不一致`)
  return { bars, result: reply.value }
}
