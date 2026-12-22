// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelContext } from './types'

// 没有数据源的区块不占版面（#2357，父规格 #2351 M-E）：面板底部只留一行灰字，缺的块写在这里；有了数据源这几块自然回到面板里。
// 行尾的「去连接」打开连接管理（实现决定 3：这一行可以打开连接管理；#2365 审查第 2 条）。两种缺法写法不同，入口是同一个：
// - unsupported：没有哪个数据源能补上（新闻服务不覆盖的市场、基本面），写「尚未支持」；
// - connectable：配一个数据源就能补上（A 股五档要在「连接 › A 股数据源」里指一个有盘口的源；新闻要装新闻包并起新闻服务），
//   每块各写一句，可见的半句说去哪配，原因放悬停提示。
/** 配了就有的一块：名字、去哪配、为什么没有。 */
export type ConnectableBlock = { name: string; how?: string; why?: string }

export function NoSourceLine({
  ctx,
  unsupported,
  connectable,
}: {
  ctx: PanelContext
  unsupported: readonly string[]
  /** 每块各自写去哪配（how，可见）与为什么没有（why，悬停提示，补充；不是唯一的说明）。 */
  connectable: readonly ConnectableBlock[]
}) {
  const { t } = useLingui()
  if (unsupported.length === 0 && connectable.length === 0) return null
  return (
    <p className="kc-no-source" data-testid="no-source-line">
      {unsupported.length > 0 && (
        <span data-testid="no-source-unsupported">{t`${unsupported.join('、')}：尚未支持`}</span>
      )}
      {connectable.map(({ name, how, why }) => (
        <span key={name} className="kc-no-source-connect" data-testid="no-source-connectable" title={why}>
          {how ? t`${name}：还没有数据源，${how}` : t`${name}：还没有数据源`}
        </span>
      ))}
      <span className="kc-no-source-connect">
        <span aria-hidden="true">·</span>
        <Button variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>
          {t({ message: '去连接', context: 'button' })}
        </Button>
      </span>
    </p>
  )
}
