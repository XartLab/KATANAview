// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Tag } from '@katana-ui/react'
import { ArrowUpRight } from 'lucide-react'
import { Button, buttonClass } from '../../ui/Button'

// BIT Securities OpenAPI（2026-12-22 核对下列官方说明）。它不支持 OAuth。
// 这里只提供开通指引。没有证券适配器时不接收任何凭据，也不向工作区注册行情或账户。
const setup = 'https://securities.bit.com/docs/getting-started'
const quotes = 'https://securities.bit.com/docs/quote/overview'
const manage = 'https://www.bit.com/my/api'

export function BitSecuritiesGuide({ onBack }: { onBack: () => void }) {
  const { t } = useLingui()
  return (
    <section className="kc-conn-form kc-bit-guide" aria-label={t`BIT 美股接入指南`}>
      <div className="kc-conn-form-wide kc-bit-head">
        <strong>{t`BIT 美股`}</strong>
        <Tag>{t`未接入`}</Tag>
        <Button size="sm" variant="ghost" onClick={onBack}>{t`返回选择`}</Button>
      </div>
      <p className="kc-conn-form-wide k-help">{t`当前版本只提供开通指南。登录 BIT 官网后，KATANA 仍无法直接读取你的证券账户。`}</p>
      <b>{t`1　证券账户`}</b>
      <div>{t`在 BIT 官网登录并开通证券账户，启用邮箱验证和短信或验证器验证。`}</div>
      <b>{t`2　证券 API`}</b>
      <div>
        {t`在 API 管理里选择 Securities API，设置令牌有效期和出口 IP 白名单。`}
        <div className="kc-bit-keys">
          <code>App Key</code>
          <code>App Secret</code>
          <code>Access Token</code>
        </div>
      </div>
      <b>{t`3　美股行情`}</b>
      <div>{t`在 BIT App 检查 OpenAPI 行情权限。网页和 App 的行情权限单独计算。`}</div>
      <p className="kc-conn-form-wide kc-okx-note is-warn">{t`密钥可能允许交易。请自行保管，不要粘贴到聊天或自定义 API。`}</p>
      <div className="kc-conn-form-wide kc-bit-links">
        <a
          className={buttonClass({ variant: 'primary', size: 'sm' })}
          href={manage}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t`打开 BIT 的 API 管理`}
          <ArrowUpRight aria-hidden="true" />
        </a>
        <a
          className={buttonClass({ variant: 'link', size: 'sm' })}
          href={setup}
          target="_blank"
          rel="noopener noreferrer"
        >{t`官方接入说明`}</a>
        <a
          className={buttonClass({ variant: 'link', size: 'sm' })}
          href={quotes}
          target="_blank"
          rel="noopener noreferrer"
        >{t`行情权限`}</a>
      </div>
    </section>
  )
}
