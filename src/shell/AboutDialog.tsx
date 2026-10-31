// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Button } from '../ui/Button'
import { ConsoleDialog } from '../ui/ConsoleDialog'
import { APP_BUILD, APP_COPYRIGHT, APP_VERSION, SOURCE_URL } from './app-info'

/**
 * 「菜单 › 关于」（#397）：标识、产品名、版本号与构建类型、版权、源码地址、风险提示。
 * 内容照 ATAS X 的 About（标识、说明、链接、版权，2026-10-19 实测）取我们有的部分：没有公司说明和隐私政策页；
 * 许可证一行等整仓声明了许可证（#373）再补，第三方开源软件清单等 #378 生成后再接。
 */
export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, i18n } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`关于`}
      plain
      width={420}
      description={t({ message: 'KATANA Console 的版本、版权与源码地址。', context: 'tooltip' })}
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          {t`关闭`}
        </Button>
      }
    >
      <div className="k-dlg-body kc-about">
        <span className="kc-about-mark" aria-hidden="true">
          K/
        </span>
        <h3 className="kc-about-name">KATANA Console</h3>
        <dl className="kc-facts kc-about-facts">
          <dt>{t`版本`}</dt>
          <dd>
            {APP_VERSION} · {t`${i18n._(APP_BUILD)}构建`}
          </dd>
          <dt>{t`版权`}</dt>
          <dd>{APP_COPYRIGHT}</dd>
          <dt>{t`源码`}</dt>
          <dd>
            <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
              {SOURCE_URL.replace('https://', '')}
            </a>
          </dd>
        </dl>
        <p className="k-help">{t({ message: '本软件不构成投资建议。', context: 'tooltip' })}</p>
      </div>
    </ConsoleDialog>
  )
}
