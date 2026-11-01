// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { rawPrint } from '@katanaview/execution/testing'
import { i18n } from '../../i18n/i18n'
import { PERP, START, tradingEnv, type TradingEnv } from '../../execution/test-env'
import type { Limit } from '../../execution/risk'
import { PanelHostContext, type PanelHost, type Prefs } from '../kit/host'
import type { PanelContext } from '../kit/types'

// 风险限额的两个面板（亏损限额、风险看板）的单测共用的测试环境：服务一侧是内存里的交易主机（真网关、真风控），
// 前端一侧是真的执行客户端（风险读数经 risk.watch 推来）和台账镜像，一个回放账户；不是产品代码，只被 .test.tsx 引入。
// 渲染成字符串，按钮点击的流程在 e2e 里测。命令都是异步的：改完用 settle() 等推送静下来再 html()。

export { PERP, START }

const opened: TradingEnv[] = []
/** 每个测试文件在 afterEach 里调它，关掉这个文件里开过的环境。 */
export const disposeEnvs = () => {
  for (const env of opened.splice(0)) env.dispose()
}

export async function mountRisk(render: (ctx: PanelContext) => ReactElement) {
  // 服务的时钟用真钟：待生效的放宽倒计时由服务算起点、页面按 Date.now() 倒数，两边要对得上
  const env = await tradingEnv({ now: () => Date.now() })
  opened.push(env)
  const { ledger, client: execution, fake, settle } = env
  const account = await env.openReplay({ name: '回放A', initialCash: '10000' })
  const host = {
    store: createStore({ prefs: { connections: [] } as unknown as Prefs, workspace: { workspaces: [] } }),
    ledger,
    execution,
    riskAction: execution.risk.action,
    showPanel: () => ({ ok: true }),
  } as unknown as PanelHost
  const ctx = { settings: {}, instance: { config: {} }, dispatch: () => ({ ok: true }) } as unknown as PanelContext
  const html = () =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <PanelHostContext value={host}>{render(ctx)}</PanelHostContext>
      </I18nProvider>,
    )
  const set = async (limit: Omit<Limit, 'accountId' | 'lossThreshold'> & { lossThreshold?: string | null }) => {
    const result = await execution.risk.action({
      type: 'limit.set',
      limit: { ...limit, accountId: account, lossThreshold: limit.lossThreshold ?? null },
      confirmed: true,
    })
    await settle()
    return result
  }
  /** 买 10 张，成交在 100，再掉到 down：浮亏 (100 − down) × 10。 */
  const loseTo = async (down: number) => {
    // 记过资金的永续账户下单要按最新价算保证金（决策记录 0026）：先放一笔逐笔，市价单才有价可算
    fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
    await settle()
    await execution.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '10' })
    fake.feed(PERP, [rawPrint(START + 10, 100, 10)])
    fake.feed(PERP, [rawPrint(START + 20, down, 1)])
    await evaluate()
  }
  /** 立刻让服务里的风控评估一遍并把读数推过来（平时每秒一次）。 */
  async function evaluate() {
    env.service.gateway.risk.sync(account)
    env.service.tick()
    await settle()
  }
  return { ledger, execution, fake, account, html, set, loseTo, settle, evaluate }
}
