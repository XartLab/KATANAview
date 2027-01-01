// SPDX-License-Identifier: AGPL-3.0-only
import type { StoragePort } from '../../workspace/model'
import type { ConsoleController } from '../../workspace/store'

// 初始化界面出不出现、开完开哪些工作区。步骤照 TSP（MIT）frontend/src/pages/Onboarding.tsx：一步一件事、做完写标记、没配好也放行。

export const ONBOARDING_KEY = 'katana.console.onboarding.v1'

/**
 * 启动时（控制器写存档之前）判一次。标记是 pending 接着弹、done 不弹；没有标记时，存过工作区或连接的是老用户，不弹；
 * 全新的记成 pending，中途刷新还在。存储读写不了的一律放行。
 */
export function onboardingAtBoot(storage: StoragePort, keys: { workspace: string; prefs: string }): 'show' | 'done' {
  try {
    const mark = storage.getItem(ONBOARDING_KEY)
    if (mark !== null) return mark === 'pending' ? 'show' : 'done'
    if (storage.getItem(keys.workspace) !== null || savedConnections(storage.getItem(keys.prefs))) return 'done'
  } catch {
    return 'done'
  }
  markOnboarding(storage, 'pending')
  return 'show'
}

/** 偏好里的连接清单不是空的（只看有没有，不解析内容）。 */
const savedConnections = (prefs: string | null) => /"connections"\s*:\s*\[\s*\{/.test(prefs ?? '')

export function markOnboarding(storage: StoragePort, mark: 'pending' | 'done'): void {
  try {
    storage.setItem(ONBOARDING_KEY, mark)
  } catch {
    /* 标记写不进也放行：这一次照样进工作台 */
  }
}

export type Market = 'crypto' | 'forex' | 'cn'
const TEMPLATE_OF: Record<Market, string> = { crypto: 'trading-desk', forex: 'trading-desk', cn: 'cn-overview' }

/** 每个市场拿来预览的代表品种。 */
export const MARKET_SYMBOL: Record<Market, string> = {
  crypto: 'BTCUSDT-PERP.OKX',
  forex: 'XAUUSDT-PERP.OKX',
  cn: '600519.XSHG',
}

/** 当前工作区里第一张 K 线图。 */
export const firstChart = (controller: ConsoleController) =>
  controller
    .activeWorkspace()
    .layout.panes.flatMap((pane) => pane.widgets)
    .find((widget) => widget.kind === 'chart')?.id

/** 选了哪些市场就开哪几份现有模板（同一份只开一次），顺序按界面上从左到右。 */
export const templatesFor = (markets: ReadonlySet<Market>): string[] => [
  ...new Set((['crypto', 'forex', 'cn'] as const).filter((id) => markets.has(id)).map((id) => TEMPLATE_OF[id])),
]

/** 连账户那一步列哪几家（现有连接目录里的）；一个都没选时全列。A 股行情不用 Key，QMT 是下单用的。 */
export function providersFor(markets: ReadonlySet<Market>): string[] {
  const all = markets.size === 0
  return [...(all || markets.has('crypto') ? ['okx', 'binance'] : []), ...(all || markets.has('cn') ? ['qmt'] : [])]
}

// 启动时判一次（main.tsx），外壳挂上时读。没人启动过（测试、面板页）就是不弹。
let open: StoragePort | null = null

export function startOnboarding(storage: StoragePort, keys: { workspace: string; prefs: string }): void {
  open = onboardingAtBoot(storage, keys) === 'show' ? storage : null
}
export const onboardingPending = () => open !== null
/** 界面分块载入前先别闪出整屏工作台（onboarding-boot.css）。 */
export const markBoot = (root: HTMLElement) => {
  if (open) root.dataset.onbBoot = ''
}
export function finishOnboarding(): void {
  if (open) markOnboarding(open, 'done')
  open = null
}

/**
 * 引导走完：打开选好的工作区，返回该切过去的那个。已经有从这份模板开的就用它，没有才新开。
 * 只有第一次打开才把品种写进现成的交易台（目录没到时图是空的）；老用户重走引导，他图上的品种一个都不动。
 */
export function applySetup(
  controller: ConsoleController,
  markets: ReadonlySet<Market>,
  firstRun: boolean,
): string | null {
  const desk = markets.has('crypto') ? MARKET_SYMBOL.crypto : markets.has('forex') ? MARKET_SYMBOL.forex : undefined
  const ids = templatesFor(markets).map((template) => {
    const { workspaces, activeWorkspaceId } = controller.store.state.workspace
    const own = workspaces.find((item) => item.origin?.kind === 'template' && item.origin.template === template)
    const symbol = template === TEMPLATE_OF.crypto ? desk : undefined
    if (!own) return controller.createWorkspaceFromTemplate(`ws-${crypto.randomUUID()}`, template, symbol)
    const chart = firstRun && symbol && own.id === activeWorkspaceId ? firstChart(controller) : undefined
    if (chart && symbol) controller.panelAction(chart, { type: 'symbol', symbol })
    return own.id
  })
  return ids[0] ?? null
}
