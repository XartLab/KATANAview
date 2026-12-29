// SPDX-License-Identifier: AGPL-3.0-only
import ExchangeOkx from '@web3icons/react/icons/exchanges/ExchangeOkx'
import { ProviderMark } from './ProviderMark'

// 填 Key 窗顶上的大标志。OKX 的单色款就是完整字标，图形只占 24 格画布的 x 3–21、y 9.3–14.7，裁到这一块（@web3icons/react，MIT）；
// 别家没有字标，用放大的图标，名字在下面的标题里。
export function ProviderLogo({ provider }: { provider: string }) {
  return (
    <span className="kc-conn-logo">
      {provider === 'okx' ? (
        <ExchangeOkx variant="mono" viewBox="3 9.3 18 5.4" width={120} height={36} aria-hidden="true" />
      ) : (
        <ProviderMark provider={provider} size={56} />
      )}
    </span>
  )
}
