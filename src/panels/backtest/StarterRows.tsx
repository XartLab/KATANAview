// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Play } from 'lucide-react'
import { useRef } from 'react'
import { pineFile } from '../../analysis/script/library'
import { INTERVAL_DEFAULTS } from '../kit/chart-interval'
import { usePanelHost } from '../kit/host'
import { applyFile } from '../kit/run-script'
import { scriptStarters, type ScriptStarter } from '../kit/script-starters'
import type { PanelAction, PanelInstance } from '../kit/types'
import { TSMOM } from './tsmom'
import './starter-rows.css'

/**
 * 没选策略时的起点：点一行就存成自己的脚本、放上图、出报告，旁边的编辑器打开它的代码。
 * 图还没选品种才替用户定：BTC 永续，没改过周期的再定 1 小时。分钟线上来回手续费就能把这几份吃光。
 */
export function StarterRows({
  chart,
  workspaceId,
  onFailure,
}: {
  chart: PanelInstance
  workspaceId: string
  onFailure: (message: string | null) => void
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const opening = useRef(false)
  const open = async ({ code, name }: ScriptStarter) => {
    onFailure(null)
    if (!chart.symbol) {
      const { barType, timeframe } = { ...INTERVAL_DEFAULTS, ...chart.config.settings }
      const plain = barType === INTERVAL_DEFAULTS.barType && timeframe === INTERVAL_DEFAULTS.timeframe
      const first: PanelAction[] = [{ type: 'symbol', symbol: TSMOM.symbol }]
      if (plain) first.push({ type: 'set', key: 'timeframe', value: 'H1' })
      for (const action of first) {
        const done = host.panelAction(chart.id, action)
        if (!done.ok) return onFailure(done.message)
      }
    }
    const scripts = () => host.store.get().prefs.scripts
    // 点过的那份没改过就接着用，不在脚本库里堆一摞一样的。
    let file = scripts().find((item) => item.language === 'pine' && item.script === code)
    if (!file) {
      const saved = await host.scriptLibraryAction(pineFile(code, name))
      if (!saved.ok) return onFailure(saved.message)
      file = scripts().find((item) => item.id === saved.id)
    }
    if (!file) return
    const placed = applyFile(host, workspaceId, chart.id, file)
    if (!placed.ok) return onFailure(placed.message)
    if (!host.showScriptPanel(chart.id, 'backtest').ok) return onFailure(placed.message ?? null)
    // 摆不下编辑器也没关系：图例上还能打开代码。
    host.showScriptPanel(chart.id, 'editor', file.id)
  }
  // 存脚本要等一会儿，连点只算第一下。
  const once = async (item: ScriptStarter) => {
    if (opening.current) return
    opening.current = true
    await open(item).finally(() => (opening.current = false))
  }
  return (
    <ul className="kc-starters">
      {scriptStarters()
        .filter((item) => item.kind === 'strategy' && item.id !== 'strategy')
        .map((item) => (
          <li key={item.id}>
            <button type="button" aria-label={t`回测${item.name}`} onClick={() => void once(item)}>
              <Play aria-hidden />
              <strong>{item.name}</strong>
              <span>{item.note}</span>
            </button>
          </li>
        ))}
    </ul>
  )
}
