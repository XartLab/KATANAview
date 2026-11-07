// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { FileCode2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  customSourcesClient,
  type CustomResult,
  type CustomSourcesClient,
  type CustomSourceSummary,
} from '../connections/custom-sources'
import { datasetName } from '../connections/dataset-names'
import { localService, type LocalServiceMonitor } from '../connections/local-service'
import { Button } from '../ui/Button'
import { CustomSourceEditor } from './CustomSourceEditor'
import { useLocalService } from './LocalServiceStatus'

// 连接列表下面的「自定义 API」（#450，#1649 并进连接窗的一张列表）：用户自己写配置接进来的 A 股数据源，一行一个（名字、供哪些标准数据集、token 存没存），
// 能改、导出配置、删、清 token。新加不在这里：添加表单的提供方里选「自定义 API…」（ConnectionForm 里放 CustomSourceEditor），存好后这里重新取。
// 这类连接只供表格（数据集），不是行情源，所以没有「连接」开关（#441）：存好就能用。没有存过的就不显示这一块。
// 配置与 token 都在本机服务那边，没连上服务这一节不显示（上面的卡片网格已经说了为什么）。

type Editing = { mode: 'edit'; summary: CustomSourceSummary } | null

const clientFor = (given: CustomSourcesClient | undefined, source: LocalServiceMonitor) => {
  if (given) return given
  const endpoint = source.endpoint()
  return endpoint ? customSourcesClient(endpoint) : null
}

const messageOf = (result: CustomResult<unknown>) => (result.ok || !('message' in result) ? '' : result.message)

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

export function CustomSourcesPane({
  monitor,
  client: given,
  reload = 0,
}: {
  monitor?: LocalServiceMonitor
  /** 测试里换成自己的；不给就按本机服务的地址建。 */
  client?: CustomSourcesClient
  /** 变了就重新取（别处存好了一个新的）。 */
  reload?: number
}) {
  const { t, i18n } = useLingui()
  const source = monitor ?? localService
  const service = useLocalService(monitor)
  const up = service.status === 'connected'
  const [items, setItems] = useState<CustomSourceSummary[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [error, setError] = useState<string | null>(null)
  /** 点过一次「删除」、等再点一次确认的那一个。 */
  const [confirming, setConfirming] = useState<string | null>(null)

  useEffect(() => {
    if (!up) return
    const client = clientFor(given, source)
    if (!client) return
    let live = true
    void client.list().then((result) => {
      if (!live) return
      if (result.ok) setItems(result.value)
      else setError(messageOf(result))
    })
    return () => {
      live = false
    }
  }, [up, given, source, reload])

  if (!up) return null
  const client = clientFor(given, source)
  if (!client) return null
  if (editing === null && error === null && (items === null || items.length === 0)) return null

  const replace = (saved: CustomSourceSummary) =>
    setItems((current) => [...(current ?? []).filter((item) => item.id !== saved.id), saved])

  const act = async (run: () => Promise<CustomResult<unknown>>, after: () => void) => {
    setError(null)
    const result = await run()
    if (result.ok) after()
    else setError(messageOf(result))
  }

  return (
    <section className="kc-custom is-inline" aria-label={t`自定义 API`}>
      {editing !== null ? (
        <CustomSourceEditor
          client={client}
          editing={editing.summary}
          onSaved={(saved) => {
            replace(saved)
            setEditing(null)
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        items !== null &&
        items.length > 0 && (
          <ul className="kc-custom-list" aria-label={t`自定义 API`}>
            {items.map((item) => (
              <li key={item.id}>
                <FileCode2 aria-hidden="true" />
                <span className="kc-custom-name">
                  <b>{item.name}</b>
                  <small>{item.datasets.map((id) => datasetName(i18n, id)).join(', ')}</small>
                </span>
                <span className="kc-custom-token">
                  {item.auth === 'none' ? t`不要 token` : item.tokenStored ? t`token 已保存` : t`缺 token`}
                </span>
                <span className="kc-custom-row-actions">
                  <Button size="sm" onClick={() => setEditing({ mode: 'edit', summary: item })}>
                    {t`改`}
                  </Button>
                  <Button size="sm" onClick={() => download(`${item.id}.yaml`, item.text)}>
                    {t`导出`}
                  </Button>
                  {item.tokenStored && (
                    <Button
                      size="sm"
                      onClick={() =>
                        void act(
                          () => client.clearToken(item.id),
                          () => replace({ ...item, tokenStored: false }),
                        )
                      }
                    >
                      {t`清 token`}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="danger"
                    aria-label={confirming === item.id ? t`确认删除 ${item.name}` : t`删除 ${item.name}`}
                    onClick={() => {
                      if (confirming !== item.id) {
                        setConfirming(item.id)
                        return
                      }
                      setConfirming(null)
                      void act(
                        () => client.remove(item.id),
                        () => setItems((current) => (current ?? []).filter((other) => other.id !== item.id)),
                      )
                    }}
                  >
                    {confirming === item.id ? t`确认删除` : t`删除`}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )
      )}
      {error !== null && (
        <p className="kc-okx-note is-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
