// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../../ui/Button'
import type { PanelContext } from './types'

// 没有数据源的区块不占版面（#2357，父规格 #2351 M-E）：面板底部只留一行灰字，写缺哪几块，「去连接」点开连接管理。
// 没有数据源就是没有，不画空壳、不挂「未实装」标签；有了数据源这几块自然回到面板里。
export function NoSourceLine({ ctx, names, hint }: { ctx: PanelContext; names: readonly string[]; hint?: string }) {
  const { t } = useLingui()
  if (names.length === 0) return null
  return (
    <p className="kc-no-source" data-testid="no-source-line" title={hint}>
      <span>{t`${names.join('、')}：还没有数据源`}</span>
      <span aria-hidden="true">·</span>
      <Button variant="link" onClick={() => ctx.openDialog({ type: 'connections' })}>
        {t({ message: '去连接', context: 'button' })}
      </Button>
    </p>
  )
}
