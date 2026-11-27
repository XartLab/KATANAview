// SPDX-License-Identifier: AGPL-3.0-only
import type { AshareRule, AshareSeverity } from '@katanaview/alerts'
import { useLingui } from '@lingui/react/macro'
import { useContext, useEffect, useRef, useState } from 'react'
import { createStore, useSelector } from '@tanstack/react-store'
import { monitorClient, type MonitorResult, type MonitorView } from '../../connections/monitor'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { PanelHostContext, type PanelHost, type Prefs } from '../kit/host'
import { AshareRuleDialog } from './AshareRuleDialog'
import { describeAshare, membersOf, typeNames } from './ashare-draft'

// A 股监控规则的列表（#2169）：建、改、停用、删除。判定与推送都在本机服务里，页面只管配置与看结果。
// 自选列表的成员是页面同步的：规则里记着的是上次同步的样子，这一页开着时列表一变就把新成员交给服务（页面关着的时候列表变了，服务不知道）。

const EMPTY = createStore<{ prefs: Pick<Prefs, 'watchlists'> }>({ prefs: { watchlists: [] } })
const NO_HOST = EMPTY as unknown as PanelHost['store']

type Run = (call: Promise<{ ok: boolean; error?: string }>, success?: string) => Promise<void>

export function AshareRules({ view, run, refresh }: { view: MonitorView; run: Run; refresh: () => void }) {
  const { t } = useLingui()
  const host = useContext(PanelHostContext)
  const watchlists = useSelector(host ? host.store : NO_HOST, (state) => state.prefs.watchlists)
  const [dialog, setDialog] = useState<{ rule?: AshareRule } | null>(null)
  const rules = view.alerts.ashare
  const destinations = view.alerts.destinations
  const severities: Record<AshareSeverity, string> = { info: t`普通`, warn: t`警告`, critical: t`重要` }
  const types = typeNames()

  // 自选列表的成员变了：同步给服务（按「分组 id + 成员」记最后一次交过的，没变不重复交）。
  const synced = useRef(new Map<string, string>())
  useEffect(() => {
    for (const rule of rules) {
      if (rule.scope !== 'watchlist_group' || !rule.group) continue
      const list = watchlists.find((item) => item.id === rule.group!.id)
      if (!list) continue
      const members = membersOf(list)
      const key = `${list.name}\u0000${members.join(',')}`
      if (key === `${rule.group.name}\u0000${rule.symbols.join(',')}` || synced.current.get(list.id) === key) continue
      synced.current.set(list.id, key)
      void monitorClient.syncAshareGroup(list.id, list.name, members).then(refresh)
    }
  }, [rules, watchlists, refresh])

  /** 服务回的失败写成一句话：规则不合格带服务给的中文原话。 */
  const failure = (result: Extract<MonitorResult, { ok: false }>) =>
    result.error === 'too_many' ? t`规则太多了` : result.problem ? textOf(result.problem) : t`没有成功：${result.error}`

  return (
    <div className="kc-mon-group" role="group" aria-label={t`A 股监控规则`}>
      <h5>{t`A 股监控规则`}</h5>
      <div>
        <Button size="sm" variant="primary" onClick={() => setDialog({})}>
          {t`建监控规则…`}
        </Button>
      </div>
      {rules.length === 0 ? (
        <p className="kc-mon-empty">{t`还没有规则：例如「板块内任一只涨停」「涨停封单额跌到 3000 万以下」「某板块 5 分钟拉升 2%」`}</p>
      ) : (
        <ul>
          {rules.map((rule) => (
            <li key={rule.id}>
              <strong>{rule.name}</strong>
              <span>{types[rule.type]}</span>
              <span>{describeAshare(rule)}</span>
              <span>{severities[rule.severity]}</span>
              <span>{rule.enabled ? t`开着` : t`停用`}</span>
              <Button size="sm" onClick={() => void run(monitorClient.editAshare(rule.id, { enabled: !rule.enabled }))}>
                {rule.enabled ? t`停用` : t`启用`}
              </Button>
              <Button size="sm" onClick={() => setDialog({ rule })}>
                {t`编辑`}
              </Button>
              <Button size="sm" variant="danger" onClick={() => void run(monitorClient.removeAshare(rule.id))}>
                {t`删除`}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {dialog && (
        <AshareRuleDialog
          key={dialog.rule?.id ?? 'new'}
          open
          rule={dialog.rule}
          destinations={destinations}
          onOpenChange={(open) => !open && setDialog(null)}
          onSubmit={async (body) => {
            const result = dialog.rule
              ? await monitorClient.editAshare(dialog.rule.id, body)
              : await monitorClient.addAshare(body)
            refresh()
            return result.ok ? null : failure(result)
          }}
        />
      )}
    </div>
  )
}
