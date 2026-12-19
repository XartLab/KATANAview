// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelContext } from './types'

// 没有数据源的区块不占版面（#2357，父规格 #2351 M-E）：面板底部只留一行灰字，缺的块写在这里；有了数据源这几块自然回到面板里。
// 行尾的「去连接」打开连接管理（实现决定 3：这一行可以打开连接管理；#2365 审查第 2 条）。两种缺法写法不同，入口是同一个：
// - unsupported：全世界还没有任何数据源提供（新闻、基本面），写「尚未支持」；
// - connectable：连一个数据源就能补上（A 股五档要在「连接 › A 股数据源」里指一个有盘口的源），可见的半句说去哪配，原因放悬停提示。
export function NoSourceLine({
  ctx,
  unsupported,
  connectable,
  how,
  why,
}: {
  ctx: PanelContext
  unsupported: readonly string[]
  connectable: readonly string[]
  /** 去哪里配（可见）。 */
  how?: string
  /** 为什么没有（悬停提示，补充；不是唯一的说明）。 */
  why?: string
}) {
  const { t } = useLingui()
  if (unsupported.length === 0 && connectable.length === 0) return null
  return (
    <p className="kc-no-source" data-testid="no-source-line">
      {unsupported.length > 0 && (
        <span data-testid="no-source-unsupported">{t`${unsupported.join('、')}：尚未支持`}</span>
      )}
      {connectable.length > 0 && (
        <span className="kc-no-source-connect" data-testid="no-source-connectable" title={why}>
          {how ? t`${connectable.join('、')}：还没有数据源，${how}` : t`${connectable.join('、')}：还没有数据源`}
        </span>
      )}
      <span className="kc-no-source-connect">
        <span aria-hidden="true">·</span>
        <Button variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>
          {t({ message: '去连接', context: 'button' })}
        </Button>
      </span>
    </p>
  )
}
