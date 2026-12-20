// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { Led } from '../../ui/Led'
import { useWatchNotice } from './derivatives-watch'

// 强平常驻记录没订全的提示条（#1995）：币安、OKX 都没有强平历史，只有本机服务订着的永续才在没开图时也记强平。
// 自选与面板里的永续比服务能常驻订阅的多（超出上限、或这个数据源暂时没连上）时，写明差几个：没订上的那几个，没开着图的时候发生的强平记不下来、也补不回来。

export function DerivativesWatchNotice() {
  const { t } = useLingui()
  const notice = useWatchNotice()
  if (!notice) return null
  const { watching, total } = notice
  return (
    <div className="kc-trial-bar" role="region" aria-label={t`强平记录`}>
      <Led state="warn" label={t`强平记录不全`} />
      <p role="status">
        <Trans>
          已常驻记录 {watching} / {total} 个永续的强平；超出的没开着图的时候不记
        </Trans>
      </p>
    </div>
  )
}
