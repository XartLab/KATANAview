// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import { connectionName, needsSecrets, providerName, sourceIdOf, type Connection } from '../connections/connection'
import { providerChoices, testedAt } from '../connections/connection-list'
import { describeConnection } from '../connections/connection-state'
import { createConnectionVault } from '../connections/connection-vault'
import { customSourcesClient } from '../connections/custom-sources'
import { sourceShortName } from '../connections/connection-view'
import { useServiceSources } from '../connections/data-sources'
import { localService } from '../connections/local-service'
import { SERVICE_PREFIX } from '../connections/service-sources'
import { sourceHealth, testSource } from '../connections/source-health'
import { Button } from '../ui/Button'
import type { ConsoleController } from '../workspace/store'
import { AccountSummary } from './AccountSummary'
import { ConnectionForm } from './ConnectionForm'
import { ConnectionRow, type TestResult } from './ConnectionRow'
import { CustomSourcesPane } from './CustomSourcesPane'
import { useLocalService, useServiceLink } from './LocalServiceStatus'
import { useOkxAccount, useServiceSourceInfos } from './use-okx-account'
import { useConnectionRows } from './use-connection-rows'

// 连接窗里的连接列表（#1458，规格 #1455）：一行一个连接，上面有「添加」。没有连接就是空态，不放样本。
// 添加和设置是一屏的表单；错误写在行内或表单里，不弹单独的对话框。网页版（没有本机服务）存不了 API Key，会写明。
// 连接窗里没有任何下单入口；实盘要密钥的连接灰着，写开放条件。

export function ConnectionList({
  controller,
  initialEditing,
  add,
}: {
  controller: ConsoleController
  /** 打开时直接展开设置的那个连接（顶栏状态药丸点的那一行）。 */
  initialEditing?: string | undefined
  /** 打开就进「添加」表单（品种搜索的「添加连接」「无数据源」来的），provider 预选提供方。 */
  add?: { provider?: string }
}) {
  const { t } = useLingui()
  const connections = useSelector(controller.store, (state) => state.prefs.connections)
  const service = useLocalService()
  const link = useServiceLink()
  const infos = useServiceSourceInfos()
  const sources = useServiceSources()
  const server = useConnectionRows()
  const account = useOkxAccount()
  const [adding, setAdding] = useState(add !== undefined)
  const [editing, setEditing] = useState<string | null>(initialEditing ?? null)
  const [testing, setTesting] = useState<string | null>(null)
  const [tests, setTests] = useState<Record<string, TestResult>>({})
  const [saved, setSaved] = useState<Record<string, string[]>>({})
  const [notice, setNotice] = useState<string | null>(null)
  /** 「自定义 API…」存好一个就加一，让下面的自定义数据源列表重新取。 */
  const [customVersion, setCustomVersion] = useState(0)

  const providers = providerChoices(
    sources.map((source) => ({ id: source.id.slice(SERVICE_PREFIX.length), name: sourceShortName(source) })),
  )
  const vaultState = server.rows?.vault ?? null
  // 自定义数据源的配置与 token 在本机服务那边，没连上服务就没有「自定义 API…」这一项。
  const serviceEndpoint = service.status === 'connected' ? localService.endpoint() : null
  const custom = serviceEndpoint
    ? {
        client: customSourcesClient(serviceEndpoint),
        onSaved: () => {
          setAdding(false)
          setCustomVersion((version) => version + 1)
        },
      }
    : undefined

  const runTest = async (connection: Connection) => {
    setTesting(connection.id)
    setTests(({ [connection.id]: _gone, ...rest }) => rest)
    const source = sources.find((item) => item.id === sourceIdOf(connection))
    let result: TestResult
    if (localService.endpoint() === null)
      result = { ok: false, text: t`连不上本机服务，测不了：请用桌面版打开 KATANA。` }
    else if (!source) result = { ok: false, text: t`本机服务没有这个数据源，测不了。` }
    else if (await testSource(connection.provider, () => source.directory())) {
      // 只测了行情请求；要密钥的连接，账户权限在保存密钥时已经验过，这里没有重测（说清测了什么，#1649）。
      const at = testedAt()
      result = needsSecrets(connection.provider)
        ? { ok: true, text: t`${at} 测试通过：行情请求成功。账户权限在保存密钥时验过，这次没有重测。` }
        : { ok: true, text: t`${at} 测试通过：行情请求成功。` }
    } else {
      const reason = sourceHealth.get(connection.provider)?.text ?? ''
      result = { ok: false, text: t`测试没通过：${reason}` }
    }
    await server.refresh()
    setTests((current) => ({ ...current, [connection.id]: result }))
    setTesting(null)
  }

  // 删除：要密钥的先删服务里的密钥，删掉了才删连接；密钥删不掉就留着连接，免得密钥留在服务里却没人管。
  const remove = async (connection: Connection): Promise<string | null> => {
    if (needsSecrets(connection.provider)) {
      const endpoint = localService.endpoint()
      if (!endpoint) return t`连不上本机服务，保存的密钥删不掉，所以连接先留着。`
      const result = await createConnectionVault(endpoint).remove(connection)
      if (!result.ok) return result.message
    }
    const result = controller.connectionAction({ type: 'remove', id: connection.id })
    await server.refresh()
    return result.ok ? null : (result.message ?? t`没有删掉`)
  }

  return (
    <section className="kc-conn-list" aria-label={t`连接列表`}>
      <div className="kc-conn-list-head">
        <p className="kc-conn-lead">{t`每个连接可以同时给行情和交易账户用。存好的连接默认是断开的，点「连接」才开始用。`}</p>
        <Button size="sm" variant="primary" disabled={adding} onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {t`添加`}
        </Button>
      </div>
      {service.status === 'absent' && (
        <p className="kc-okx-note is-warn" role="status">
          {t`网页版存不了 API Key：密钥要交给本机服务加密保存。请用桌面版打开 KATANA；没有 Key 的公开行情不受影响。`}
        </p>
      )}
      {notice && (
        <p className="kc-okx-note is-error" role="alert">
          {notice}
        </p>
      )}
      {adding && (
        <ConnectionForm
          mode={{ kind: 'add', provider: add?.provider }}
          providers={providers}
          vault={vaultState}
          controller={controller}
          custom={custom}
          onCancel={() => setAdding(false)}
          onDone={(id, warnings) => {
            setAdding(false)
            setSaved((current) => ({ ...current, [id]: warnings }))
            void server.refresh()
          }}
        />
      )}
      {connections.length === 0 && !adding ? (
        <div className="kc-conn-empty" role="status">
          <b>{t`还没有连接`}</b>
          <p>{t`点「添加」，选一个提供方，填好 API Key 保存，再在列表里点「连接」。`}</p>
        </div>
      ) : (
        <ul className="kc-conn-rows">
          {connections.map((connection) => {
            const info = infos.find((item) => item.id === connection.provider) ?? null
            const failure = sources.find((item) => item.id === sourceIdOf(connection))?.failure
            const row =
              needsSecrets(connection.provider) && server.rows
                ? (server.rows.rows.find((item) => item.id === connection.id) ?? null)
                : undefined
            const heldBy = row?.heldBy ? connections.find((item) => item.id === row.heldBy) : undefined
            const channels = describeConnection(connection, {
              service,
              link,
              info,
              failure,
              verifying: testing === connection.id,
              server: row,
              holderName: heldBy ? connectionName(heldBy) : undefined,
              accountLive: account.live,
            })
            const warnings = [...new Set([...(row?.warnings ?? []), ...(saved[connection.id] ?? [])])]
            const showSummary = connection.on && row?.active && account.live && account.state !== null
            return (
              <ConnectionRow
                key={connection.id}
                connection={connection}
                providerLabel={
                  providers.find((item) => item.id === connection.provider)?.name ?? providerName(connection.provider)
                }
                channels={channels}
                warnings={warnings}
                test={tests[connection.id] ?? null}
                testing={testing === connection.id}
                summary={
                  showSummary && account.state ? (
                    <AccountSummary state={account.state} label={t`${connectionName(connection)} 账户`} />
                  ) : null
                }
                form={
                  editing === connection.id ? (
                    <ConnectionForm
                      mode={{ kind: 'edit', connection }}
                      providers={providers}
                      vault={vaultState}
                      controller={controller}
                      onCancel={() => setEditing(null)}
                      onDone={(id, newWarnings) => {
                        setEditing(null)
                        setSaved((current) => ({ ...current, [id]: newWarnings }))
                        void server.refresh()
                      }}
                    />
                  ) : null
                }
                onToggle={() => {
                  // 点了连接 / 断开，之前的测试结果就过时了：收起来。
                  setTests(({ [connection.id]: _gone, ...rest }) => rest)
                  const result = controller.connectionAction({ type: 'setOn', id: connection.id, on: !connection.on })
                  setNotice(result.ok ? null : (result.message ?? null))
                }}
                onAutoConnect={(next) =>
                  controller.connectionAction({ type: 'update', id: connection.id, patch: { autoConnect: next } })
                }
                onTest={() => void runTest(connection)}
                onSettings={() => setEditing(editing === connection.id ? null : connection.id)}
                onDelete={() => remove(connection)}
              />
            )
          })}
        </ul>
      )}
      <CustomSourcesPane reload={customVersion} />
    </section>
  )
}
