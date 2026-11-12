// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo } from 'react'
import { activeTool } from '../../analysis/tools'
import { openSourceIds } from '../../connections/connection'
import { useServiceSources } from '../../connections/data-sources'
import { datasetProvider } from '../../connections/sources'
import { usePanelHost } from '../kit/host'

// 看板的页脚（#1801，工业文档的终端方言）：左边一行小字写这块看板的数据从哪些连接来（各格工具要的数据集现在由谁提供，取连接名），
// 右边一条色标：这块看板用到的几种颜色各一段（强调、涨、跌、提示），悬停写明各是什么。涨跌两段跟着涨跌配色走。

export function BoardFoot({ tools }: { tools: readonly string[] }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(host.store, (state) => state.prefs.datasetSources)
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  // 本机服务的数据源列表到了要重算（datasetProvider 按它取）。
  const service = useServiceSources()
  const sources = useMemo(() => {
    const names = new Set<string>()
    for (const tool of tools)
      for (const dataset of activeTool(tool, '', mine).datasets) {
        const provider = datasetProvider(dataset, connections, choices)
        if (provider?.name) names.add(provider.name)
      }
    return [...names]
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- service 不在这里读，只用来在服务的数据源列表到达时重算
  }, [tools, mine, connections, choices, service])
  return (
    <footer className="kc-board-foot">
      <span className="kc-board-sources">
        <i>{t`来源`}</i>
        {sources.length > 0 ? sources.join(' · ') : t`没有连接提供这块看板的数据`}
      </span>
      <span className="kc-board-swatch" title={t`色标：强调 · 涨 · 跌 · 提示`} aria-hidden="true">
        <i className="is-accent" />
        <i className="is-up" />
        <i className="is-down" />
        <i className="is-warn" />
      </span>
    </footer>
  )
}
