// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { openSourceIds } from '../../connections/connect/connection'
import { useServiceSources } from '../../connections/sources/data-sources'
import {
  checkPageFields,
  checkNewPage,
  pageHasSecret,
  SECRET_PAGE_PROBLEM,
  dimensionFields,
  MAX_PAGE_ITEMS,
  MAX_PAGE_LIMIT,
  MAX_PAGE_NAME,
  metricFields,
  startingPage,
  type PageIssue,
} from '../../analysis/user-page'
import { aggregateName, pageFieldName } from '../../analysis/user-page-columns'
import {
  COUNT_KEY,
  metricKey,
  PAGE_AGGREGATES,
  type PageAggregate,
  type PageDefinition,
  type PageTemplate,
} from '../../analysis/user-page-rows'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { webEnv, WebPageView } from '../../panels/analysis/WebPageView'
import { checkTemplate, DEFAULT_ZOOM, PLACEHOLDERS } from '../../analysis/web-page'
import type { ConsoleController } from '../../workspace/store'
import { datasetChoices, issuesAt } from './page-editor-model'
import { PageColumnsField } from './PageColumnsField'
import { PageFiltersField } from './PageFiltersField'

// 左边按数据集声明的字段拼页面，右边预览真实数据；校验问题按 path 写在出错的那一项下面。
// 预览的表格按需加载，设置窗口打开时不先拉它。
const UserPageView = lazy(() =>
  import('../../analysis/UserPageView').then((module) => ({ default: module.UserPageView })),
)

const PLACEHOLDER_LIST = PLACEHOLDERS.map((name) => `{${name}}`).join(' ')

export function PageEditor({
  controller,
  id,
  initial,
  onDone,
}: {
  controller: ConsoleController
  /** 改哪一张；新建是 null。 */
  id: string | null
  initial: PageDefinition
  onDone: (saved: string | null) => void
}) {
  const { t, i18n } = useLingui()
  const connections = useSelector(controller.store, (state) => openSourceIds(state.prefs.connections))
  const choices = useSelector(controller.store, (state) => state.prefs.datasetSources)
  const service = useServiceSources()
  const datasets = useMemo(
    () => datasetChoices(i18n, connections),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- service 不在函数里读，只用来在服务的数据集清单变了时重算
    [i18n, connections, service],
  )
  const [draft, setDraft] = useState<PageDefinition>(initial)
  // URL 嵌入页的预览只在离开网址框后换：边打边嵌会向半截域名发请求。
  const [previewUrl, setPreviewUrl] = useState(initial.url ?? '')
  const [previewZoom, setPreviewZoom] = useState(DEFAULT_ZOOM)
  const embed = draft.template === 'embed'
  // 点过保存才把所有问题摊开；之前只写跟所选字段有关的（名字空着这类不在一打开就标红）。
  const [tried, setTried] = useState(false)
  const [saveIssues, setSaveIssues] = useState<readonly PageIssue[]>([])
  // 第几次点保存没过：每次都把第一处问题滚进视野（表单比窗口高，名字空着时问题在最上面）。
  const [attempt, setAttempt] = useState(0)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (attempt === 0) return
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid="true"], .kc-upage-error')
    first?.scrollIntoView({ block: 'center' })
    if (first?.matches('input')) first.focus()
  }, [attempt])
  const chosen = datasets.find((item) => item.id === draft.dataset)
  const fields: readonly DatasetField[] = chosen?.spec.fields ?? []
  const shape = checkNewPage(draft)
  // 网页地址再按这里的实际环境查一遍（本应用自己的页面、正式版的本机 http 嵌不了）。
  const target =
    embed && shape.ok ? checkTemplate({ preset: null, url: draft.url ?? '', zoom: previewZoom }, webEnv()) : null
  // 打开带密钥的旧页就指出来，不等点保存。
  const fieldIssues = pageHasSecret(draft)
    ? [{ path: 'url', problem: SECRET_PAGE_PROBLEM }]
    : target
      ? target.ok
        ? []
        : [{ path: 'url', problem: target.reason }]
      : shape.ok && chosen
        ? checkPageFields(shape.definition, fields)
        : []
  const shapeIssues = shape.ok ? [] : shape.issues.filter((issue) => issue.problem !== SECRET_PAGE_PROBLEM)
  const issues = tried ? [...shapeIssues, ...fieldIssues, ...saveIssues] : fieldIssues
  const at = (path: string) => issuesAt(i18n, issues, path)

  // 预览不等名字：名字空着照样画；还没填完的筛选先不算（填完就生效），别的形状问题写在预览里。
  const previewing = useMemo(() => {
    const named = { ...draft, name: draft.name.trim() || 'preview' }
    const first = checkNewPage(named)
    if (first.ok) return first
    const broken = new Set(first.issues.flatMap((issue) => /^filters\.(\d+)\./.exec(issue.path)?.[1] ?? []).map(Number))
    return checkNewPage({ ...named, filters: named.filters.filter((_, index) => !broken.has(index)) })
  }, [draft])

  const update = (patch: Partial<PageDefinition>) => {
    setSaveIssues([])
    setDraft((current) => ({ ...current, ...patch }))
  }
  const restart = (template: PageTemplate, dataset: string) => {
    const spec = datasets.find((item) => item.id === dataset)?.spec
    const next = startingPage(template, dataset, spec?.fields ?? [])
    setSaveIssues([])
    setPreviewUrl('')
    setDraft((current) => ({
      ...next,
      name: current.name,
      ...(current.dataset === dataset ? { filters: current.filters } : {}),
    }))
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (!shape.ok || fieldIssues.length > 0) return setAttempt((count) => count + 1)
    const result =
      id === null
        ? controller.userPageAction({ type: 'create', definition: draft })
        : controller.userPageAction({ type: 'update', id, definition: draft })
    if (!result.ok) {
      setSaveIssues(result.issues)
      return setAttempt((count) => count + 1)
    }
    onDone(result.id ?? id)
  }

  const fieldOptions = (list: readonly DatasetField[]) =>
    list.map((field) => [field.name, pageFieldName(i18n, field, field.name)] as const)
  const datasetOptions = datasets.map((item) => {
    const name = item.name
    const text = item.needsParams ? t`${name}（要填参数，还不支持）` : item.usable ? name : t`${name}（未连接）`
    return [item.id, text] as const
  })
  // 要参数的数据集（板块类型、板块名…）灰着：取它必须给参数，自建页面还没有填参数的地方；已经选了的（导入的）不灰，预览里写取不到的原因。
  const paramOnly = new Set(
    datasets.filter((item) => item.needsParams && item.id !== draft.dataset).map((item) => item.id),
  )
  const sortOptions: (readonly [string, string])[] =
    draft.template === 'dimension'
      ? [
          [COUNT_KEY, t`行数`],
          ...(draft.metrics ?? []).map(
            (metric) =>
              [
                metricKey(metric),
                `${aggregateName(i18n, metric.op)}${pageFieldName(
                  i18n,
                  fields.find((field) => field.name === metric.field),
                  metric.field,
                )}`,
              ] as const,
          ),
        ]
      : fieldOptions(fields)
  const errors = (path: string) =>
    at(path).map((text) => (
      <p key={text} className="kc-upage-error" role="alert">
        {text}
      </p>
    ))

  return (
    <form
      ref={form}
      className="kc-upage-editor"
      noValidate
      onSubmit={save}
      aria-label={id === null ? t`新建自建页面` : t`编辑自建页面`}
    >
      <div className="kc-upage-form">
        <label className="kc-upage-field">
          <span className="kc-upage-label">{t`名字`}</span>
          <TextInput
            aria-label={t`页面名字`}
            maxLength={MAX_PAGE_NAME}
            value={draft.name}
            placeholder={t`例如：板块热度`}
            aria-invalid={at('name').length > 0 || undefined}
            onChange={(event) => update({ name: event.target.value })}
          />
          {errors('name')}
        </label>
        <div className="kc-upage-field">
          <span className="kc-upage-label">{t`模板`}</span>
          <Segmented
            label={t`模板`}
            value={draft.template}
            options={[
              ['dimension', t`维度热度榜`],
              ['ranking', t`指标排名榜`],
              ['table', t`明细表`],
              ['embed', t`URL 嵌入页`],
            ]}
            onValue={(template) => restart(template as PageTemplate, draft.dataset)}
          />
        </div>
        {embed && (
          <label className="kc-upage-field">
            <span className="kc-upage-label">{t`网址`}</span>
            <TextInput
              aria-label={t`网址`}
              inputMode="url"
              value={draft.url ?? ''}
              placeholder="https://"
              aria-invalid={at('url').length > 0 || undefined}
              onChange={(event) => update({ url: event.target.value })}
              onBlur={() => setPreviewUrl(draft.url ?? '')}
            />
            <span className="kc-upage-hint">{t`仅 https，${PLACEHOLDER_LIST} 换为联动品种`}</span>
            {errors('url')}
          </label>
        )}
        {!embed && (
          <div className="kc-upage-field">
            <span className="kc-upage-label">{t`数据集`}</span>
            {datasets.length === 0 ? (
              <p className="kc-upage-hint">{t`连上本机服务后才有数据集可选。`}</p>
            ) : (
              <Select
                label={t`数据集`}
                value={chosen ? draft.dataset : null}
                placeholder={t`选一个数据集`}
                options={datasetOptions}
                disabledOptions={paramOnly}
                onValue={(dataset) => restart(draft.template, dataset)}
              />
            )}
            {errors('dataset')}
          </div>
        )}

        {chosen && draft.template === 'dimension' && (
          <>
            <div className="kc-upage-field">
              <span className="kc-upage-label">{t`分组字段`}</span>
              {dimensionFields(fields).length === 0 ? (
                <p className="kc-upage-hint">{t`这个数据集没有可分组的字段。`}</p>
              ) : (
                <Select
                  label={t`分组字段`}
                  value={draft.dimension ?? null}
                  placeholder={t`选一个类别字段`}
                  options={fieldOptions(dimensionFields(fields))}
                  onValue={(dimension) => update({ dimension })}
                />
              )}
              {errors('dimension')}
            </div>
            <fieldset className="kc-upage-field">
              <legend>{t`指标`}</legend>
              <p className="kc-upage-hint">{t`每组自带行数；可再加数值的平均、最大、最小。`}</p>
              {(draft.metrics ?? []).map((metric, index) => {
                const position = index + 1
                return (
                  <div className="kc-upage-filter" key={metricKey(metric)}>
                    <Select
                      label={t`第 ${position} 项指标的算法`}
                      value={metric.op}
                      options={PAGE_AGGREGATES.map((op) => [op, aggregateName(i18n, op)] as const)}
                      onValue={(op) =>
                        update({
                          metrics: (draft.metrics ?? []).map((item, at2) =>
                            at2 === index ? { ...item, op: op as PageAggregate } : item,
                          ),
                        })
                      }
                    />
                    <Select
                      label={t`第 ${position} 项指标的字段`}
                      value={metric.field}
                      options={fieldOptions(metricFields(fields))}
                      onValue={(field) =>
                        update({
                          metrics: (draft.metrics ?? []).map((item, at2) =>
                            at2 === index ? { ...item, field } : item,
                          ),
                        })
                      }
                    />
                    <IconButton
                      label={t`删掉第 ${position} 项指标`}
                      onClick={() => update({ metrics: (draft.metrics ?? []).filter((_, at2) => at2 !== index) })}
                    >
                      ×
                    </IconButton>
                    {errors(`metrics.${index}`)}
                  </div>
                )
              })}
              <Button
                size="sm"
                disabled={metricFields(fields).length === 0 || (draft.metrics ?? []).length >= MAX_PAGE_ITEMS}
                onClick={() => {
                  const used = new Set((draft.metrics ?? []).map(metricKey))
                  const next = metricFields(fields)
                    .flatMap((field) => PAGE_AGGREGATES.map((op) => ({ field: field.name, op })))
                    .find((metric) => !used.has(metricKey(metric)))
                  if (next) update({ metrics: [...(draft.metrics ?? []), next] })
                }}
              >
                {t`加一项指标`}
              </Button>
              {errors('metrics')}
            </fieldset>
          </>
        )}

        {chosen && draft.template === 'ranking' && (
          <div className="kc-upage-field">
            <span className="kc-upage-label">{t`排名字段`}</span>
            <div className="kc-upage-inline">
              <Select
                label={t`排名字段`}
                value={draft.rankBy ?? null}
                placeholder={t`选一个数值字段`}
                options={fieldOptions(metricFields(fields))}
                onValue={(rankBy) =>
                  update({ rankBy, sort: { field: rankBy, descending: draft.sort?.descending ?? true } })
                }
              />
              <Segmented
                label={t`排名方向`}
                value={draft.sort?.descending === false ? 'asc' : 'desc'}
                options={[
                  ['desc', t`从大到小`],
                  ['asc', t`从小到大`],
                ]}
                onValue={(order) =>
                  draft.rankBy && update({ sort: { field: draft.rankBy, descending: order === 'desc' } })
                }
              />
            </div>
            {errors('rankBy')}
          </div>
        )}

        {chosen && draft.template !== 'dimension' && (
          <PageColumnsField
            fields={fields}
            value={draft.columns}
            onValue={(columns) => update({ columns })}
            label={draft.template === 'ranking' ? t`名次后面列哪些` : t`列哪些（按点的次序）`}
            errors={at('columns')}
          />
        )}

        {chosen && (
          <PageFiltersField
            fields={fields}
            value={draft.filters}
            onValue={(filters) => update({ filters })}
            errorsAt={(index) => at(`filters.${index}`)}
          />
        )}

        {chosen && draft.template !== 'ranking' && (
          <div className="kc-upage-field">
            <span className="kc-upage-label">{t`排序`}</span>
            <div className="kc-upage-inline">
              <Select
                label={t`按哪一列排`}
                value={draft.sort?.field ?? (draft.template === 'dimension' ? COUNT_KEY : null)}
                placeholder={t`照数据集原来的次序`}
                options={sortOptions}
                onValue={(field) => update({ sort: { field, descending: draft.sort?.descending ?? true } })}
              />
              <Segmented
                label={t`排序方向`}
                value={
                  // 明细表没选排序列时照原次序，方向两个都不亮；热度榜默认按行数从多到少。
                  !draft.sort && draft.template === 'table' ? null : draft.sort?.descending === false ? 'asc' : 'desc'
                }
                options={[
                  ['desc', t`从大到小`],
                  ['asc', t`从小到大`],
                ]}
                onValue={(order) =>
                  update({
                    sort: {
                      field:
                        draft.sort?.field ?? (draft.template === 'dimension' ? COUNT_KEY : (fields[0]?.name ?? '')),
                      descending: order === 'desc',
                    },
                  })
                }
              />
            </div>
            {errors('sort')}
          </div>
        )}

        {chosen && (
          <label className="kc-upage-field">
            <span className="kc-upage-label">{t`只看前几行`}</span>
            <TextInput
              size="sm"
              inputMode="numeric"
              className="kc-upage-limit"
              aria-label={t`只看前几行`}
              placeholder={t`全部`}
              value={draft.limit === undefined ? '' : String(draft.limit)}
              onChange={(event) => {
                const text = event.target.value.trim()
                const number = Number(text)
                const { limit: _drop, ...rest } = draft
                setSaveIssues([])
                setDraft(text === '' ? rest : { ...rest, limit: Number.isFinite(number) ? number : Number.NaN })
              }}
            />
            <span className="kc-upage-hint">{t`最多 ${MAX_PAGE_LIMIT}`}</span>
            {errors('limit')}
          </label>
        )}

        {errors('')}
        <div className="kc-upage-actions">
          <Button onClick={() => onDone(null)}>{t`取消`}</Button>
          <Button type="submit" variant="primary">
            {id === null ? t`保存并启用` : t`保存`}
          </Button>
        </div>
      </div>

      <section className="kc-upage-preview" aria-label={t`预览`}>
        <header>
          <h4>{t`预览`}</h4>
        </header>
        {embed ? (
          previewUrl.trim() === '' ? (
            <p className="kc-upage-hint">{t`填好网址、离开输入框后预览。`}</p>
          ) : pageHasSecret({ url: previewUrl }) ? (
            <p className="kc-upage-hint">{i18n._(SECRET_PAGE_PROBLEM)}</p>
          ) : (
            <div className="kc-upage-panel">
              <WebPageView
                params={{ preset: null, url: previewUrl, zoom: previewZoom }}
                symbol={null}
                onZoom={setPreviewZoom}
                onEdit={() => form.current?.querySelector<HTMLElement>('input[inputmode="url"]')?.focus()}
              />
            </div>
          )
        ) : !chosen ? (
          <p className="kc-upage-hint">{t`选好数据集后预览。`}</p>
        ) : previewing.ok ? (
          <Suspense
            fallback={
              <p className="kc-upage-hint">
                <Skeleton shape="inline" label={t`正在载入预览…`} />
              </p>
            }
          >
            <UserPageView definition={previewing.definition} connections={connections} choices={choices} preview />
          </Suspense>
        ) : (
          <ul className="kc-upage-state">
            {previewing.issues.map((issue) => {
              const text = issuesAt(i18n, [issue], issue.path)[0] ?? ''
              return <li key={`${issue.path}:${text}`}>{text}</li>
            })}
          </ul>
        )}
      </section>
    </form>
  )
}
