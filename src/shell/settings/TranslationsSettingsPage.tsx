// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton, SearchField } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useSelector } from '@tanstack/react-store'
import { contexts } from 'virtual:message-classes'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { catalogs } from '../../i18n/i18n'
import { SOURCE_LOCALE, type Locale } from '../../i18n/locale'
import { MAX_OVERRIDE_LENGTH, MAX_OVERRIDES_PER_LOCALE, sameOverrides } from '../../i18n/overrides'
import {
  exportPo,
  filterRows,
  languageMismatch,
  planImport,
  readPo,
  type ImportPlan,
  type RowFilter,
  type TranslationRow,
} from '../../i18n/translation-rows'
import { userLocales } from '../../i18n/user-locales-app'
import { downloadText } from '../../panels/kit/download'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { TranslationEditor } from './TranslationEditor'
import { TranslationTable } from './TranslationTable'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 翻译」（#1513，规格 #1460 实现决定 6）：条目表、编辑、导入导出 .po、新建语言。
// 照 Poedit（条目表加编辑区、过滤、导入导出）和 Weblate（每条显示上下文、保存并下一条、按 id 或文字搜）；差别是条目分层（用户 > 扩展包 > 内置 > 源文），
// 用户只改用户层，每条标明现在显示的是哪一层。改完立刻生效：改的是运行时合并的用户层，不用刷新。
// 存哪：改一两条存个人偏好 Prefs.translations（上限 500 条）；整套用户新建的语言存 IndexedDB（src/i18n/user-locale-store.ts）。

type Panel =
  | { kind: 'import'; fileName: string; plan: ImportPlan; language: string | null }
  | { kind: 'export'; mode: 'all' | 'mine' }
  | { kind: 'new'; tag: string; copyFrom: string; error: string | null }
  | { kind: 'delete' }

export function TranslationsSettingsPage({ controller, show, entry }: SettingsPageProps) {
  const { t } = useLingui()
  const translations = useSelector(controller.store, (state) => state.prefs.translations)
  const version = useSyncExternalStore(catalogs.subscribe, catalogs.version, catalogs.version)
  const list = catalogs.locales(false)
  const [locale, setLocale] = useState<Locale>(() => {
    const active = catalogs.activeLocale()
    return active && active !== SOURCE_LOCALE
      ? active
      : (list.find((item) => item.tag !== SOURCE_LOCALE)?.tag ?? SOURCE_LOCALE)
  })
  const kind = list.find((item) => item.tag === locale)?.kind ?? 'builtin'
  const latest = translations[locale]
  // 偏好每次从存储现读，对象换了内容不一定变：按内容比较，没变就沿用旧对象，表不重建。
  const [overrides, setOverridesState] = useState(latest)
  if (!sameOverrides(overrides, latest)) setOverridesState(latest)
  const [rows, setRows] = useState<TranslationRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<RowFilter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(entry ?? null)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let live = true
    void catalogs.rows(locale, overrides).then((next) => {
      if (!live) return
      setRows(next)
      setLoaded(true)
    })
    return () => {
      live = false
    }
  }, [locale, overrides, version])

  const shown = useMemo(() => filterRows(rows, filter, query, locale, SOURCE_LOCALE), [rows, filter, query, locale])
  const row = rows.find((item) => item.id === selected) ?? null
  const at = row ? shown.findIndex((item) => item.id === row.id) : -1
  const next = at >= 0 && at + 1 < shown.length ? shown[at + 1] : null
  const mineCount = rows.reduce((sum, item) => sum + (item.user === null ? 0 : 1), 0)

  const write = async (changes: Record<string, string | null>): Promise<boolean> => {
    setFailure(null)
    if (kind === 'user') {
      try {
        const { tooLong } = await userLocales.edit(locale, changes)
        if (tooLong > 0) {
          setFailure(
            t`有 ${plural(tooLong, { other: '# 条译文' })}超过 ${plural(MAX_OVERRIDE_LENGTH, { other: '# 个字' })}，没存。`,
          )
          return false
        }
        return true
      } catch (error) {
        console.error('用户语言的译文没存下来', error)
        setFailure(t`没存下来：存储写不进去，请重试`)
        return false
      }
    }
    const { rejected, tooLong } = controller.setTranslations(locale, changes)
    if (tooLong > 0) {
      setFailure(
        t`有 ${plural(tooLong, { other: '# 条译文' })}超过 ${plural(MAX_OVERRIDE_LENGTH, { other: '# 个字' })}，没存。`,
      )
      return false
    }
    if (rejected > 0) {
      setNotice(
        t`每种内置语言最多改 ${plural(MAX_OVERRIDES_PER_LOCALE, { other: '# 条' })}，有 ${plural(rejected, { other: '# 条' })}没存。改得多就「新建语言」，整套存起来没有这个上限。`,
      )
      return false
    }
    return true
  }

  const changeLocale = (tag: string) => {
    setLocale(tag)
    setRows([])
    setPanel(null)
    setNotice(null)
    setFailure(null)
    setLoaded(false)
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    const { entries, ignored, problems, language } = await readPo(
      await file.text(),
      new Set(rows.map((item) => item.id)),
    )
    setNotice(null)
    setPanel({ kind: 'import', fileName: file.name, plan: planImport(rows, entries, { ignored, problems }), language })
  }
  const overLimit = (plan: ImportPlan) => kind !== 'user' && mineCount + plan.add.length > MAX_OVERRIDES_PER_LOCALE

  const confirmImport = async (plan: ImportPlan) => {
    const changes = Object.fromEntries([...plan.add, ...plan.overwrite].map((item) => [item.id, item.text]))
    // 先关预览再写：确认按钮不能连点两次；写失败时页面上有错误提示，重新选文件再导。
    setPanel(null)
    setNotice(null)
    if (await write(changes)) {
      setNotice(
        t`已导入：新增 ${plural(plan.add.length, { other: '# 条' })}，覆盖 ${plural(plan.overwrite.length, { other: '# 条' })}，跳过 ${plural(plan.problems.length, { other: '# 条' })}有问题的。`,
      )
    }
  }

  const doExport = (mode: 'all' | 'mine') => {
    const text = exportPo(rows, { locale, mode, sourceLocale: SOURCE_LOCALE, contexts, now: new Date() })
    downloadText(text, `${locale}${mode === 'mine' ? '-mine' : ''}.po`, 'text/x-gettext-translation;charset=utf-8')
    setPanel(null)
  }

  const createLocale = async (state: Extract<Panel, { kind: 'new' }>) => {
    setFailure(null)
    let result
    try {
      result = await userLocales.create(
        state.tag.trim(),
        state.copyFrom === '' ? null : state.copyFrom,
        translations[state.copyFrom],
      )
    } catch (error) {
      console.error('新建的语言没存下来', error)
      setPanel({ ...state, error: t`没建成：存储写不进去，请重试` })
      return
    }
    if (!result.ok) {
      setPanel({
        ...state,
        error: result.reason === 'invalid' ? t`语言标签如 fr、pt-BR、ja` : t`已经有这种语言了`,
      })
      return
    }
    setLocale(result.tag)
    setRows([])
    setLoaded(false)
    setPanel(null)
    setNotice(
      result.skipped > 0
        ? t`已新建 ${result.tag}，复制了 ${plural(result.copied, { other: '# 条' })}，${plural(result.skipped, { other: '# 条' })}带复数的没复制（显示中文原文）。到「设置 › 外观」的界面语言里选它。`
        : t`已新建 ${result.tag}，复制了 ${plural(result.copied, { other: '# 条' })}。没复制的显示中文原文。到「设置 › 外观」的界面语言里选它。`,
    )
  }

  const filters: readonly (readonly [RowFilter, string])[] = [
    ['all', t`全部`],
    ['untranslated', t`未译`],
    ['mine', t`我改过的`],
    ['problems', t`有问题`],
  ]
  const copyOptions: readonly (readonly [string, string])[] = [
    ['', t`空白`],
    ...list.filter((item) => item.tag !== SOURCE_LOCALE).map((item) => [item.tag, item.name] as const),
  ]

  const fileLanguage = panel?.kind === 'import' ? panel.language : null

  if (!show('entries')) return null
  return (
    <div className="kc-tr" role="region" aria-label={t`翻译条目`}>
      <div className="kc-tr-bar">
        <Select
          label={t`语言`}
          value={locale}
          options={list.map((item) => [item.tag, item.name] as const)}
          onValue={changeLocale}
          width={150}
        />
        <SearchField
          size="sm"
          className="kc-tr-search w-auto"
          label={t`搜索条目`}
          placeholder={t`搜 id、源文、译文`}
          labels={{ clear: t`清空搜索` }}
          value={query}
          onValueChange={setQuery}
        />
        <Button size="sm" disabled={!loaded} onClick={() => fileInput.current?.click()}>
          {t`导入 .po`}
        </Button>
        <Button size="sm" disabled={!loaded} onClick={() => setPanel({ kind: 'export', mode: 'all' })}>
          {t`导出 .po`}
        </Button>
        <Button size="sm" onClick={() => setPanel({ kind: 'new', tag: '', copyFrom: 'en', error: null })}>
          {t`新建语言`}
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".po,.pot,text/x-gettext-translation"
          hidden
          aria-label={t`选择 .po 文件`}
          onChange={(event) => {
            void onFile(event.target.files?.[0])
            event.target.value = ''
          }}
        />
      </div>
      <div className="kc-tr-bar">
        <Segmented
          label={t`过滤`}
          value={filter}
          options={filters}
          onValue={(value) => setFilter(value as RowFilter)}
        />
        <span className="kc-tr-count" role="status">
          {loaded ? (
            t`${plural(shown.length, { other: '#' })} / ${plural(rows.length, { other: '# 条' })}`
          ) : (
            <Skeleton shape="inline" label={t`读取中…`} />
          )}
        </span>
        {kind === 'user' && (
          <Button size="sm" variant="danger" onClick={() => setPanel({ kind: 'delete' })}>
            {t`删除这种语言`}
          </Button>
        )}
      </div>
      {notice && (
        <p className="kc-tr-notice" role="status">
          {notice}
        </p>
      )}
      {failure && (
        <p className="kc-tr-notice is-bad" role="alert">
          {failure}
        </p>
      )}
      {panel?.kind === 'import' && (
        <section className="kc-tr-panel" aria-label={t`导入预览`}>
          <p>
            <b>{panel.fileName}</b>{' '}
            {t`新增 ${plural(panel.plan.add.length, { other: '# 条' })}，覆盖 ${plural(panel.plan.overwrite.length, { other: '# 条' })}，${plural(panel.plan.problems.length, { other: '# 条' })}有问题（跳过）`}
            {panel.plan.unchanged + panel.plan.ignored > 0 &&
              t`；另有 ${plural(panel.plan.unchanged, { other: '# 条' })}没变化、${plural(panel.plan.ignored, { other: '# 条' })}空译文或待核对，不导入`}
          </p>
          {panel.plan.problems.length > 0 && (
            <ul className="kc-tr-problems">
              {panel.plan.problems.slice(0, 20).map((item) => (
                <li key={item.id}>
                  <code>{item.id}</code> {item.reason}
                </li>
              ))}
              {panel.plan.problems.length > 20 && (
                <li>{t`…还有 ${plural(panel.plan.problems.length - 20, { other: '# 条' })}`}</li>
              )}
            </ul>
          )}
          {languageMismatch(panel.language, locale) && (
            <p className="kc-tr-hint" role="status">
              {t`这份文件的语言是 ${fileLanguage}，和所选的 ${locale} 不一样；这不影响导入，确认文件没错再点「确认导入」`}
            </p>
          )}
          {overLimit(panel.plan) && (
            <p className="kc-tr-issue is-bad">
              {t`内置语言最多改 ${plural(MAX_OVERRIDES_PER_LOCALE, { other: '# 条' })}，导入后会超过。请改成「新建语言」，整套存起来没有这个上限。`}
            </p>
          )}
          <div className="kc-tr-actions">
            <Button
              variant="primary"
              size="sm"
              disabled={overLimit(panel.plan) || panel.plan.add.length + panel.plan.overwrite.length === 0}
              onClick={() => void confirmImport(panel.plan)}
            >
              {t`确认导入`}
            </Button>
            <Button size="sm" onClick={() => setPanel(null)}>
              {t`取消`}
            </Button>
          </div>
        </section>
      )}
      {panel?.kind === 'export' && (
        <section className="kc-tr-panel" aria-label={t`导出 .po`}>
          <Segmented
            label={t`导出范围`}
            value={panel.mode}
            options={[
              ['all', t`合并后的完整目录`],
              ['mine', t`只导我改过的`],
            ]}
            onValue={(mode) => setPanel({ kind: 'export', mode: mode === 'mine' ? 'mine' : 'all' })}
          />
          <div className="kc-tr-actions">
            <Button variant="primary" size="sm" onClick={() => doExport(panel.mode)}>
              {t`下载`}
            </Button>
            <Button size="sm" onClick={() => setPanel(null)}>
              {t`取消`}
            </Button>
          </div>
        </section>
      )}
      {panel?.kind === 'new' && (
        <section className="kc-tr-panel" aria-label={t`新建语言`}>
          <div className="kc-tr-form">
            <TextInput
              size="sm"
              aria-label={t`语言标签`}
              placeholder={t`语言标签，如 fr、pt-BR`}
              value={panel.tag}
              autoComplete="off"
              onChange={(event) => setPanel({ ...panel, tag: event.target.value, error: null })}
            />
            <Select
              label={t`从哪种语言复制`}
              value={panel.copyFrom}
              options={copyOptions}
              onValue={(copyFrom) => setPanel({ ...panel, copyFrom })}
              width={150}
            />
          </div>
          {panel.error && <p className="kc-tr-issue is-bad">{panel.error}</p>}
          <div className="kc-tr-actions">
            <Button
              variant="primary"
              size="sm"
              disabled={panel.tag.trim() === ''}
              onClick={() => void createLocale(panel)}
            >
              {t`创建`}
            </Button>
            <Button size="sm" onClick={() => setPanel(null)}>
              {t`取消`}
            </Button>
          </div>
        </section>
      )}
      {panel?.kind === 'delete' && (
        <section className="kc-tr-panel" aria-label={t`删除语言`}>
          <p>{t`删掉 ${locale} 和它里面的全部译文，不能恢复，正用着它的界面会回到中文`}</p>
          <div className="kc-tr-actions">
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setFailure(null)
                void userLocales
                  .remove(locale)
                  .then(() =>
                    changeLocale(
                      list.find((item) => item.kind === 'builtin' && item.tag !== SOURCE_LOCALE)?.tag ?? SOURCE_LOCALE,
                    ),
                  )
                  .catch((error: unknown) => {
                    console.error('用户语言没删掉', error)
                    setFailure(t`没删掉：浏览器的存储写不进去。这种语言还在，可以再试一次。`)
                    setPanel(null)
                  })
              }}
            >
              {t`确认删除`}
            </Button>
            <Button size="sm" onClick={() => setPanel(null)}>
              {t`取消`}
            </Button>
          </div>
        </section>
      )}
      <TranslationTable rows={shown} selected={selected} onSelect={setSelected} />
      {row ? (
        <TranslationEditor
          key={`${locale}\n${row.id}`}
          row={row}
          context={contexts[row.id]}
          hasNext={next !== null}
          onSave={(text, goNext) => {
            // 存的和内置译文一样，就等于没改：删掉用户层那条，不留一份重复的覆盖
            const value = kind === 'builtin' && text === row.builtin ? null : text
            void (text === '' ? Promise.resolve(true) : write({ [row.id]: value })).then((ok) => {
              if (ok && goNext && next) setSelected(next.id)
            })
          }}
          userLocale={kind === 'user'}
          onRevert={() => void write({ [row.id]: null })}
        />
      ) : (
        <p className="kc-tr-hint">
          {selected !== null && loaded
            ? t`这种语言里没有这条文案（${selected}）。`
            : t`在上面挑一条，在这里编辑它的译文。`}
        </p>
      )}
    </div>
  )
}
