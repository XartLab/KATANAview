// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState, type ChangeEvent } from 'react'
import { datasetName } from '../connections/dataset-names'
import { useServiceSources } from '../connections/data-sources'
import { knownDataset } from '../connections/sources'
import { renderProblem } from '../i18n/problem'
import {
  checkPageFields,
  exportPage,
  parsePageFile,
  startingPage,
  type PageIssue,
  type UserPage,
} from '../analysis/user-page'
import type { PageDefinition, PageTemplate } from '../analysis/user-page-rows'
import { downloadText } from '../panels/kit/download'
import { formatMonthDayMinute } from '../time/format'
import { Button, buttonClass } from '../ui/Button'
import { Toggle } from '../ui/Toggle'
import { PageEditor } from './PageEditor'
import { PageTemplateCards } from './PageTemplateCards'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 自建页面」（#2783，TSP U03 / U02）：自建分析页的清单、新建（先挑模板）、编辑、导出、导入、删除，每张一个启停开关。
// 停用的不进「+ 新面板」目录与分析组件的工具菜单、开着它的面板也不取数，列表里写是谁停的、什么时候、为什么；
// 打开时数据集的字段对不上（装载失败）的会被自动停用并写原因，在这里改好定义保存就重新启用。
// TSP 把它放在「设置 › 页面管理 › 扩展页面」（frontend/src/pages/settings/ExtPages.tsx，提交 ef7a9c9c，2026-12-08 读）；
// 我们的页面存在个人偏好里（同「我的工具」），不进本机服务。

type Mode = { kind: 'list' } | { kind: 'pick' } | { kind: 'edit'; id: string | null; initial: PageDefinition }

const TEMPLATE_NAMES: Readonly<Record<PageTemplate, MessageDescriptor>> = {
  dimension: msg`维度热度榜`,
  ranking: msg`指标排名榜`,
  table: msg`明细表`,
}

export function PagesSettingsPage({ controller, show }: SettingsPageProps) {
  const { t, i18n } = useLingui()
  const pages = useSelector(controller.store, (state) => state.prefs.userPages)
  useServiceSources()
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const [confirming, setConfirming] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)
  if (!show('pages')) return null

  if (mode.kind === 'edit')
    return (
      <div className="kc-settings-rows kc-upage-page">
        <PageEditor
          controller={controller}
          id={mode.id}
          initial={mode.initial}
          onDone={(saved) => {
            setMode({ kind: 'list' })
            if (saved) setNotice({ text: t`已保存`, bad: false })
          }}
        />
      </div>
    )

  const pick = (template: PageTemplate) => {
    // 数据集不替人挑（按编号排第一的多半不是想要的），编辑器里先选数据集，预览随即出来。
    setMode({ kind: 'edit', id: null, initial: startingPage(template, '', []) })
  }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const text = await file.text()
    const join = (issues: readonly PageIssue[]) =>
      issues.map((issue) => renderProblem(issue.problem, i18n)).join(t({ message: '；', context: 'separator' }))
    // 导入前先对着现在的数据集查字段（服务报过这个数据集时）：对不上的不收，免得导进来一打开就装载失败。
    const parsed = parsePageFile(text)
    const known = parsed.ok ? knownDataset(parsed.definition.dataset) : null
    const fieldIssues = parsed.ok && known ? checkPageFields(parsed.definition, known.spec.fields) : []
    if (fieldIssues.length > 0) return setNotice({ text: t`没导入「${file.name}」：${join(fieldIssues)}`, bad: true })
    const result = controller.userPageAction({ type: 'import', text })
    setNotice(
      result.ok
        ? { text: t`已导入「${file.name}」`, bad: false }
        : { text: t`没导入「${file.name}」：${join(result.issues)}`, bad: true },
    )
  }
  const offText = (page: UserPage): string => {
    const off = page.off
    if (!off) return t`已停用`
    const when = formatMonthDayMinute(off.at)
    return off.by === 'load' ? t`${when} 装载失败，自动停用：${off.reason}` : t`你在 ${when} 停用`
  }

  return (
    <div className="kc-settings-rows kc-upage-page">
      <p className="kc-packs-note">
        {t`把一个数据集的字段拼成一张分析页，不写代码。启用的页在「+ 新面板 › 自建页面」和分析组件的工具菜单里；停用的不进目录、不取数。`}
      </p>
      <div className="kc-upage-toolbar">
        <Button
          variant="primary"
          onClick={() => setMode({ kind: mode.kind === 'pick' ? 'list' : 'pick' })}
          aria-expanded={mode.kind === 'pick'}
        >
          {t`新建页面…`}
        </Button>
        <label className={buttonClass()}>
          {t`导入…`}
          <input
            type="file"
            accept="application/json,.json"
            className="kc-upage-file"
            onChange={(event) => void importFile(event)}
          />
        </label>
      </div>
      {mode.kind === 'pick' && <PageTemplateCards onPick={pick} />}
      {notice && (
        <p className={notice.bad ? 'kc-packs-error' : 'kc-packs-note'} role={notice.bad ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}
      <ul className="kc-upage-list" aria-label={t`自建页面`}>
        {pages.map((page) => {
          const { definition } = page
          const dataset = datasetName(i18n, definition.dataset, knownDataset(definition.dataset)?.spec.name)
          return (
            <li key={page.id} className={page.enabled ? undefined : 'is-off'}>
              <Toggle
                checked={page.enabled}
                label={t`启用「${definition.name}」`}
                onChange={(enabled) => controller.userPageAction({ type: 'enable', id: page.id, enabled })}
              />
              <div className="kc-upage-row-main">
                <span className="kc-upage-row-name" title={definition.name}>
                  {definition.name}
                </span>
                <span className="kc-packs-badge">{i18n._(TEMPLATE_NAMES[definition.template])}</span>
                <span className="kc-upage-row-meta" title={definition.dataset}>
                  {dataset}
                </span>
                {!page.enabled && (
                  <span className={`kc-upage-row-off${page.off?.by === 'load' ? ' is-bad' : ''}`}>{offText(page)}</span>
                )}
              </div>
              <div className="kc-upage-row-actions">
                {confirming === page.id ? (
                  <>
                    <Button size="sm" onClick={() => setConfirming(null)}>
                      {t`不删了`}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        controller.userPageAction({ type: 'delete', id: page.id })
                        setConfirming(null)
                        setNotice({ text: t`已删「${definition.name}」`, bad: false })
                      }}
                    >
                      {t`确定删除`}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" onClick={() => setMode({ kind: 'edit', id: page.id, initial: definition })}>
                      {t`编辑`}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        downloadText(exportPage(page), `${definition.name}.katana-page.json`, 'application/json')
                      }
                    >
                      {t`导出`}
                    </Button>
                    <Button size="sm" onClick={() => setConfirming(page.id)}>
                      {t`删除…`}
                    </Button>
                  </>
                )}
              </div>
            </li>
          )
        })}
        {pages.length === 0 && <li className="kc-packs-note">{t`还没有自建页面：点「新建页面…」挑一个模板开始。`}</li>}
      </ul>
    </div>
  )
}
