// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { describeLocalService } from '../../connections/service/local-service'
import { copyText } from '../../panels/kit/export-markdown'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button, buttonClass } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { useMarkdownLabels } from '../../ui/markdown-helpers'
import { APP_BUILD, APP_COPYRIGHT, APP_VERSION, SOURCE_URL } from '../app-info'
import { useLocalService } from '../connections/LocalServiceStatus'
import { AboutDocDialog } from './AboutDocDialog'
import { loadLicense, loadNotices } from './about-texts'
import type { SettingsPageProps } from './settings-types'
import { checkForUpdate, type UpdateCheck } from './update-check'

// 「设置 › 关于」：版本与构建、本机服务、检查更新、软件许可、第三方声明。原来的「菜单 › 关于」窗口并进这里，菜单里的「关于」直接打开这一页。
// 检查更新只在点按钮时发一次请求（读 GitHub Releases 的公开列表，update-check.ts），只提示、不下载不安装；没点过就不说「已是最新」。
// 设置项的 id 在 settings-pages.ts 的登记表里。

const ITEMS = ['version', 'service', 'update', 'license', 'notices'] as const

const RELEASES_PAGE = `${SOURCE_URL}/releases`

export function AboutSettingsPage({ show }: SettingsPageProps) {
  const { t, i18n } = useLingui()
  const service = useLocalService()
  const view = describeLocalService(service)
  const build = i18n._(APP_BUILD)
  const labels = useMarkdownLabels()
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const [update, setUpdate] = useState<'checking' | UpdateCheck | null>(null)
  const [doc, setDoc] = useState<'license' | 'notices' | null>(null)
  const running = useRef<AbortController | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => () => running.current?.abort(), [])

  const copy = async () => {
    const label = view.label
    const serviceVersion = service.status === 'connected' ? service.version : null
    const lines = [
      t`KATANA Console ${APP_VERSION} · ${build}`,
      serviceVersion === null ? label : t`${label}，版本 ${serviceVersion}`,
    ]
    setCopied((await copyText(lines.join('\n'))) ? 'ok' : 'failed')
  }
  const check = async () => {
    running.current?.abort()
    const control = new AbortController()
    running.current = control
    setUpdate('checking')
    const result = await checkForUpdate(APP_VERSION, { online: navigator.onLine, signal: control.signal })
    if (!control.signal.aborted) setUpdate(result)
  }

  const openDoc = (which: 'license' | 'notices', button: HTMLElement) => {
    opener.current = button
    setDoc(which)
  }

  const all = ITEMS.every(show)
  return (
    <>
      {all && (
        <div className="kc-about">
          <span className="kc-about-mark" aria-hidden="true">
            K/
          </span>
          <span className="kc-about-text">
            <h4 className="kc-about-name">KATANA Console</h4>
            <small>{APP_COPYRIGHT}</small>
          </span>
        </div>
      )}
      <div className="kc-settings-rows">
        {show('version') && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`版本`}
              <small>{t`${APP_VERSION} · ${build}构建`}</small>
              {copied !== null && (
                <small role="status">{copied === 'ok' ? t`已复制` : t`没复制上：浏览器不让写剪贴板`}</small>
              )}
            </span>
            <Button size="sm" onClick={() => void copy()}>
              {t`复制版本信息`}
            </Button>
          </div>
        )}
        {show('service') && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              <span className="kc-about-service">
                <span aria-hidden="true" className="kc-service-led">
                  <Led state={view.led} label={view.label} />
                </span>
                {view.label}
              </span>
              <small>{view.detail}</small>
            </span>
          </div>
        )}
        {show('update') && (
          <>
            <div className="kc-alert-row">
              <span className="kc-alert-label">
                {t`检查更新`}
                <small>{t`只提示有没有新版，不会自动下载或安装`}</small>
                <UpdateStatus update={update} />
              </span>
              <span className="kc-alert-actions">
                {update !== null && update !== 'checking' && update.kind === 'newer' && (
                  <a
                    className={buttonClass({ variant: 'primary', size: 'sm' })}
                    href={update.release.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t`查看新版`}
                  </a>
                )}
                {update !== null &&
                  update !== 'checking' &&
                  update.kind === 'failed' &&
                  update.reason !== 'offline' && (
                    <a
                      className={buttonClass({ size: 'sm' })}
                      href={RELEASES_PAGE}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t`打开发布页`}
                    </a>
                  )}
                <Button size="sm" pending={update === 'checking'} onClick={() => void check()}>
                  {t`检查更新`}
                </Button>
              </span>
            </div>
            {update !== null && update !== 'checking' && update.kind === 'newer' && (
              <div className="kc-about-notes" role="region" aria-label={t`更新说明`}>
                {update.release.notes.trim() === '' ? (
                  <p className="k-help">{t`这一版没有写更新说明。`}</p>
                ) : (
                  <Markdown text={update.release.notes} labels={labels} />
                )}
              </div>
            )}
          </>
        )}
        {show('license') && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`软件许可`}
              <small>{t`AGPL-3.0-only：源码公开，许可全文可以在这里读`}</small>
            </span>
            <span className="kc-alert-actions">
              <a className={buttonClass({ size: 'sm' })} href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
                {t`源码`}
              </a>
              <Button size="sm" onClick={(event) => openDoc('license', event.currentTarget)}>
                {t`许可全文`}
              </Button>
            </span>
          </div>
        )}
        {show('notices') && (
          <div className="kc-alert-row">
            <span className="kc-alert-label">
              {t`第三方声明`}
              <small>{t`随应用分发的字体、图标和借用的开源代码，各自的出处与许可`}</small>
            </span>
            <Button size="sm" onClick={(event) => openDoc('notices', event.currentTarget)}>
              {t`查看`}
            </Button>
          </div>
        )}
      </div>
      {all && <p className="k-help kc-about-note">{t({ message: '本软件不构成投资建议。', context: 'tooltip' })}</p>}
      <AboutDocDialog
        open={doc === 'license'}
        onOpenChange={(open) => !open && setDoc(null)}
        title={t`软件许可`}
        description={t({ message: 'AGPL-3.0 许可全文，随应用打包。', context: 'tooltip' })}
        load={loadLicense}
        finalFocus={() => opener.current}
      />
      <AboutDocDialog
        open={doc === 'notices'}
        onOpenChange={(open) => !open && setDoc(null)}
        title={t`第三方声明`}
        description={t({ message: '随应用分发的第三方材料及其许可证，随应用打包。', context: 'tooltip' })}
        load={loadNotices}
        markdown
        finalFocus={() => opener.current}
      />
    </>
  )
}

export function UpdateStatus({ update }: { update: 'checking' | UpdateCheck | null }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (update === null) return null
  if (update === 'checking') return <small role="status">{t`正在检查…`}</small>
  if (update.kind === 'none') return <small role="status">{t`还没有发布过版本。`}</small>
  if (update.kind === 'failed') {
    const code = update.reason === 'status' ? update.status : 0
    const text = {
      offline: t`现在没有联网，联网以后再检查。`,
      unreachable: t`连不上 GitHub：可能没联网，或者网络被限制了。`,
      timeout: t`GitHub 没有及时回应，网络可能不通，稍后再试。`,
      limited: t`GitHub 暂时不让查（短时间内查得太多），过一会儿再试。`,
      missing: t`GitHub 上找不到这个项目的发布页。`,
      status: t`GitHub 回了 ${code}，稍后再试。`,
      unreadable: t`GitHub 的回答读不懂，没法比较版本。`,
    }[update.reason]
    return <small role="status">{text}</small>
  }
  const { release } = update
  const version = release.version
  if (update.kind === 'latest') return <small role="status">{t`已是最新版本 ${version}`}</small>
  if (update.kind === 'ahead') return <small role="status">{t`现在的版本比已发布的最新版（${version}）还新`}</small>
  const date = release.publishedAt === null ? null : formatDate(release.publishedAt, zone)
  const meta = [release.prerelease ? t`预发布` : null, date === null ? null : t`发布于 ${date}`]
    .filter((part) => part !== null)
    .join(' · ')
  return (
    <>
      <small role="status">{t`有新版 ${version}`}</small>
      {meta !== '' && <small>{meta}</small>}
    </>
  )
}
