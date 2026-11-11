// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Tif } from '../../execution/client'
import { Select } from '../../ui/Select'

// 「更多设置」（#1046，#387 第二刀）：折叠区，现在只有有效期（TIF）。能选哪些由 Gateway 按账户的场所报（host.execution.tifsOf），
// 面板不写死列表：只有 GTC 的账户（回放、模拟）把它写成文字、不给下拉，并写出原因。市价单没有有效期，调用方不渲染这一块。

const TIF_ORDER: readonly Tif[] = ['GTC', 'IOC', 'FOK', 'post_only']

export function MoreSettings({
  options,
  value,
  onValue,
  replay,
}: {
  /** 网关报的这个账户能选的有效期。 */
  options: readonly Tif[]
  value: Tif
  onValue: (tif: Tif) => void
  /** 回放账户：只有 GTC 时原因写成回放账户的事。 */
  replay: boolean
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const name = (tif: Tif) =>
    tif === 'GTC' ? 'GTC' : tif === 'IOC' ? 'IOC' : tif === 'FOK' ? 'FOK' : t`只做 Maker（post-only）`
  const shown = TIF_ORDER.filter((tif) => options.includes(tif))
  const fixed = shown.length <= 1
  return (
    <section className="kc-ot-more" aria-label={t`更多设置`}>
      <button
        type="button"
        className="kc-ot-more-toggle"
        aria-expanded={open}
        aria-controls="kc-ot-more-body"
        onClick={() => setOpen((current) => !current)}
      >
        {t`更多设置`}
      </button>
      {open && (
        <div id="kc-ot-more-body" className="kc-ot-more-body">
          <div className="kc-ot-qty-head">
            <span className="kc-ot-label">{t`有效期`}</span>
            {fixed ? (
              <span className="kc-ot-tif-fixed" aria-label={t`有效期`}>
                {replay ? t`GTC（回放账户只支持 GTC）` : t`GTC（该场所只支持 GTC）`}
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
        </div>
      )}
    </section>
  )
}
