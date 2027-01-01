// SPDX-License-Identifier: AGPL-3.0-only
import { Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  describeInstallInput,
  packsClient,
  packsStore,
  type AddInspection,
  type PackEntry,
} from '../../connections/service/packs'
import { log } from '../../logging/log'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { Toggle } from '../../ui/Toggle'
import { PackDetail } from './PackDetail'
import { joinList } from './packs-model'
import type { SettingsPageProps } from './settings-types'

// 「设置 › 扩展」（#2058，决策记录 0055）：列出已装的扩展包（内置的与装进来的）、版本、状态；点一个进详情（权限、登记了什么、卸载）。
// 交互照 DeepSeek Harness 的插件管理与 VS Code 的扩展视图：列表 → 详情，装之前把权限给人看、人确认才登记。
// 装和卸载只有人能点（会动本机进程与网络权限，#2056 实现决定 8）；Agent 经 window.katana 只读（packs.list / packs.get）。
// 安装来源先只认本地路径与 github:owner/repo#ref（别的写法服务会拒并说原因）。

type Install = { kind: 'idle' } | { kind: 'working'; text: string } | { kind: 'confirm'; add: AddInspection }

export function PacksSettingsPage({ controller, show }: SettingsPageProps) {
  const { t } = useLingui()
  const state = useSyncExternalStore(packsStore.subscribe, packsStore.get, packsStore.get)
  const [selected, setSelected] = useState<string | null>(null)
  const [spec, setSpec] = useState('')
  const [install, setInstall] = useState<Install>({ kind: 'idle' })
  const [notice, setNotice] = useState('')
  // 正在启停的包：等服务回话时开关先灰着，免得连点两次。
  const [switching, setSwitching] = useState<string | null>(null)
  // 装到一半（权限还在等人答复）关掉设置页就当取消，不让服务白等十分钟（#2087 审阅 3）。
  const latest = useRef(install)
  useEffect(() => {
    latest.current = install
  })
  useEffect(
    () => () => {
      const current = latest.current
      if (current.kind === 'confirm') void packsClient.decide(current.add.id, false)
    },
    [],
  )
  if (!show('list')) return null
  if (state.status !== 'ready')
    return (
      <div className="kc-settings-rows">
        <p className="kc-packs-note" role="status">
          {state.status === 'loading' ? (
            <Skeleton shape="inline" label={t`正在取扩展清单…`} />
          ) : (
            t`没有连上本机服务：扩展包装在服务里，要先连上它。`
          )}
        </p>
      </div>
    )
  const { view } = state
  const pack = selected === null ? undefined : view.packs.find((entry) => entry.id === selected)

  const start = async () => {
    const source = spec.trim()
    if (source === '') return
    setNotice('')
    setInstall({ kind: 'working', text: t`正在装进来并读清单…` })
    log.info('packs', `安装扩展：${describeInstallInput(source)}`)
    const result = await packsClient.add(source)
    if (result.ok) setInstall({ kind: 'confirm', add: result.value })
    else {
      setInstall({ kind: 'idle' })
      setNotice(result.message || t`没装上：连不上本机服务`)
    }
  }
  const decide = async (approve: boolean) => {
    if (install.kind !== 'confirm') return
    const id = install.add.id
    setInstall({ kind: 'working', text: approve ? t`正在登记…` : t`正在撤掉…` })
    const result = await packsClient.decide(id, approve)
    setInstall({ kind: 'idle' })
    if (!result.ok) setNotice(result.message || t`没装上`)
    else if (result.value.installed) {
      setSpec('')
      setNotice(t`已安装`)
    } else setNotice(t`没有安装`)
  }
  const reconfirm = async (entry: PackEntry) => {
    if (entry.name === null) return
    setNotice('')
    setInstall({ kind: 'working', text: t`正在读新权限…` })
    const result = await packsClient.reconfirm(entry.name)
    if (result.ok) setInstall({ kind: 'confirm', add: result.value })
    else {
      setInstall({ kind: 'idle' })
      setNotice(result.message || t`没连上本机服务`)
    }
  }
  const remove = async (entry: PackEntry) => {
    if (entry.name === null) return
    const result = await packsClient.remove(entry.name)
    log.info('packs', `${result.ok ? '卸载扩展' : '卸载扩展失败'}：${entry.id}`)
    setSelected(null)
    setNotice(result.ok ? t`已卸载 ${entry.id}` : result.message || t`没卸载成：连不上本机服务`)
  }

  const toggle = async (entry: PackEntry, enabled: boolean) => {
    setNotice('')
    setSwitching(entry.id)
    const result = await packsClient.setEnabled(entry.id, enabled)
    setSwitching(null)
    log.info('packs', `${enabled ? '启用' : '停用'}扩展${result.ok ? '' : '失败'}：${entry.id}`)
    if (!result.ok) setNotice(result.message || t`没改成：连不上本机服务`)
  }

  if (pack)
    return (
      <div className="kc-settings-rows">
        <PackDetail
          view={view}
          pack={pack}
          controller={controller}
          onBack={() => setSelected(null)}
          onRemove={remove}
          onReconfirm={reconfirm}
        />
      </div>
    )
  return (
    <div className="kc-settings-rows kc-packs">
      <ul className="kc-packs-list" aria-label={t`已装的扩展`}>
        {view.packs.map((entry) => (
          <li key={entry.id} className="kc-packs-item">
            {/* 权限变了待确认的先走「查看并确认」，开关灰着。 */}
            <Toggle
              checked={entry.state === 'active'}
              disabled={switching !== null || entry.needsConfirmation !== null}
              label={t`启用 ${entry.id}`}
              onChange={(enabled) => void toggle(entry, enabled)}
            />
            <button type="button" className="kc-packs-row" onClick={() => setSelected(entry.id)}>
              <span className="kc-packs-name">{entry.id}</span>
              <span className="kc-packs-version">{entry.version ?? ''}</span>
              <span className="kc-packs-badge">{entry.builtin ? t`内置` : t`已安装`}</span>
              {entry.state === 'disabled' && <span className="kc-packs-badge">{t`已停用`}</span>}
              {entry.state === 'failed' && (
                <span className="kc-packs-badge is-bad">
                  {entry.needsConfirmation ? t`权限变了，待确认` : t`装载失败，已停用`}
                </span>
              )}
            </button>
            {entry.state === 'failed' && entry.error && !entry.needsConfirmation && (
              <p className="kc-packs-error kc-packs-reason" title={entry.error}>
                {entry.error.split('\n')[0]}
              </p>
            )}
          </li>
        ))}
        {view.packs.length === 0 && <li className="kc-packs-note">{t`还没有扩展包`}</li>}
      </ul>
      {view.installable ? (
        <div className="kc-packs-install">
          <label className="kc-appearance-title" htmlFor="kc-packs-spec">
            {t`安装扩展`}
          </label>
          <div className="kc-packs-install-row">
            <TextInput
              id="kc-packs-spec"
              value={spec}
              placeholder={t`本地路径，或 github:owner/repo#ref`}
              onChange={(event) => setSpec(event.target.value)}
              disabled={install.kind !== 'idle'}
            />
            <Button onClick={() => void start()} disabled={install.kind !== 'idle' || spec.trim() === ''}>
              {t`安装…`}
            </Button>
          </div>
        </div>
      ) : (
        <p className="kc-packs-note">{t`这个服务没有数据目录，装不了扩展（桌面版与网页版有）。`}</p>
      )}
      {install.kind === 'working' && (
        <p className="kc-packs-note" role="status">
          {install.text}
        </p>
      )}
      {install.kind === 'confirm' && (
        <section className="kc-packs-confirm" aria-label={t`确认权限`}>
          <h3>{t`安装 ${install.add.pack.id} ${install.add.pack.version}？`}</h3>
          <ul>
            <li>
              {t`要连的网络域名：`}
              {install.add.pack.permissions.network.length ? joinList(install.add.pack.permissions.network) : t`无`}
            </li>
            <li>
              {t`要起的运行器命令：`}
              {install.add.pack.permissions.runner.length ? joinList(install.add.pack.permissions.runner) : t`无`}
            </li>
            <li>{t`它永远不能下单、读账户、读密钥。`}</li>
          </ul>
          <div className="kc-packs-actions">
            <Button variant="primary" onClick={() => void decide(true)}>
              {t`同意并安装`}
            </Button>
            <Button onClick={() => void decide(false)}>{t`取消安装`}</Button>
          </div>
        </section>
      )}
      {notice && (
        <p className="kc-packs-note" role="status">
          {notice}
        </p>
      )}
    </div>
  )
}
