// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Channels } from '../../panels/run-center/Channels'
import { useMonitor } from '../../panels/run-center/use-monitor'
import type { SettingsPageProps } from '../settings/settings-types'

// 「设置 › 推送渠道」（#2921）：告警发到哪。版式照手机 App 的设置页（带品牌图标的分组行）；渠道与规则分开：
// 开着的渠道自动收到所有要处理的告警，价格提醒、监控规则、静默在运行中心的「告警规则」里。
// 判定与推送都在本机服务里：没连上服务就只写这一句，不画空表单。设置项的 id 在 settings-pages.ts 的登记表里。
export function ChannelsSettingsPage({ show }: SettingsPageProps) {
  const { t } = useLingui()
  const monitor = useMonitor()
  if (monitor.view === null)
    return (
      <section className="kc-mon-alerts" aria-label={t`渠道与推送记录`}>
        {show('list') && (
          <div className="kc-mon-group">
            <h5>{t`通知渠道`}</h5>
            <p className="kc-mon-empty" role="status">
              {monitor.failed ? t`没有连上本机服务：通知渠道跑在本机服务里` : t`正在读通知渠道`}
            </p>
          </div>
        )}
        {show('deliveries') && (
          <div className="kc-mon-group">
            <h5>{t`最近的推送`}</h5>
            <p className="kc-mon-empty">{t`连上本机服务以后才有记录`}</p>
          </div>
        )}
      </section>
    )
  return <Channels view={monitor.view} refresh={monitor.refresh} show={show} />
}
