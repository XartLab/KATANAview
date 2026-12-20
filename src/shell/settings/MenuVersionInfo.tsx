// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { describeLocalService } from '../../connections/service/local-service'
import { Led } from '../../ui/Led'
import { APP_BUILD, APP_VERSION } from '../app-info'
import { useLocalService } from '../connections/LocalServiceStatus'

/**
 * 主菜单里的版本信息块：不可点的灰字。位置照 ATAS X 的账号信息块（邮箱、License type、Expiration、Platform version，2026-10-19 实测，#397）；
 * 我们没有账号也没有许可证，所以放：版本号、构建类型（开发 / 正式）、本机服务的状态（读顶栏同一个监视器，不另造）。
 */
export function MenuVersionInfo() {
  const { t, i18n } = useLingui()
  const service = describeLocalService(useLocalService())
  return (
    <div className="kc-menu-info" role="group" aria-label={t`版本信息`}>
      <div className="kc-menu-info-row">
        <span>
          {t`版本`} {APP_VERSION}
        </span>
        <span>{t`${i18n._(APP_BUILD)}构建`}</span>
      </div>
      <div className="kc-menu-info-row" title={service.detail}>
        {/* 灯的意思已经在旁边的字里；菜单里不放 role=img（菜单的子项只许是菜单项或分组），灯只留给眼睛。 */}
        <span aria-hidden="true" className="kc-service-led">
          <Led state={service.led} label={service.label} />
        </span>
        <span>{service.label}</span>
      </div>
    </div>
  )
}
