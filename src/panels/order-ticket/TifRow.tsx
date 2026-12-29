// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Tif } from '../../execution/client'
import { Select } from '../../ui/Select'

// 有效期（TIF，#1046）：照 TradingView 新版下单面板（2026-12-17）直接摆一行，不再收进「更多设置」。能选哪些由 Gateway 按账户的场所报
// （host.execution.tifsOf），面板不写死列表：只有 GTC 的账户（回放、模拟）把它写成文字、不给下拉。市价单没有有效期，调用方不渲染这一行。

const TIF_ORDER: readonly Tif[] = ['GTC', 'DAY', 'IOC', 'FOK', 'post_only']

export function TifRow({
  options,
  value,
  onValue,
}: {
  /** 网关报的这个账户能选的有效期。 */
  options: readonly Tif[]
  value: Tif
  onValue: (tif: Tif) => void
}) {
  const { t } = useLingui()
  const name = (tif: Tif): string =>
    tif === 'GTC'
      ? 'GTC'
      : tif === 'DAY'
        ? t`DAY（当日有效）`
        : tif === 'IOC'
          ? 'IOC'
          : tif === 'FOK'
            ? 'FOK'
            : t`只做 Maker（post-only）`
  const shown = TIF_ORDER.filter((tif) => options.includes(tif))
  return (
    <div className="kc-ot-tif">
      <span className="kc-ot-label">{t`有效期`}</span>
      {shown.length <= 1 ? (
        <span className="kc-ot-tif-fixed" aria-label={t`有效期`}>
          {shown[0] ? name(shown[0]) : 'GTC'}
        </span>
      ) : (
        <Select
          label={t`有效期`}
          value={value}
          options={shown.map((tif) => [tif, name(tif)] as const)}
          onValue={(next) => {
            const tif = shown.find((item) => item === next)
            if (tif) onValue(tif)
          }}
        />
      )}
    </div>
  )
}
