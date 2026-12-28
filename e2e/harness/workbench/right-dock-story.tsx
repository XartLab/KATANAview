// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { MAIN } from './fixtures'

/**
 * 交易布局右边那几块（下单、市场深度、自选、品种详情）本来就是各自目录里的面板，只经 PanelHost 跟宿主打交道：
 * 这里不另造假宿主，直接用面板测试台（panel.html）挂真面板，行情走 pnpm dev:workbench 起的本机服务的模拟行情。
 * 一次只挂一块：测试台一页要拉上千个模块，几块同时开太占内存。
 */
const PANELS = [
  ['orderTicket', '下单'],
  ['dom', '市场深度'],
  ['watchlist', '自选'],
  ['symbolDetails', '品种详情'],
] as const

export function RightDockStory() {
  const [kind, setKind] = useState<(typeof PANELS)[number][0]>('orderTicket')
  const src = `./panel.html?${new URLSearchParams({ kind, symbol: MAIN.ref, width: '360', height: '620', toolbar: 'on' })}`
  return (
    <div>
      <div className="kc-wb-flags" role="tablist" aria-label="右边的面板">
        {PANELS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={kind === id} onClick={() => setKind(id)}>
            {label}
          </button>
        ))}
      </div>
      <iframe key={kind} title={kind} src={src} className="kc-wb-frame" />
    </div>
  )
}
