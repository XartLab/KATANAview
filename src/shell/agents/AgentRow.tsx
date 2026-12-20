// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { useWorkspaceName } from '../../panels/kit/use-workspace-name'
import { useSelector } from '@tanstack/react-store'
import { Bot, ChevronDown, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { summarizeDenials } from '../../connections/agent/agent-denials'
import {
  AGENT_KIND_NAMES,
  DEFAULT_LEVELS,
  firstOpenLevel,
  LEVEL_NAMES,
  levelBlockedReason,
  PRESETS,
  presetOf,
  RESOURCE_INFO,
  RESOURCES,
  type AgentGrant,
  type Level,
  type Resource,
} from '../../connections/agent/agent-permissions'
import { log } from '../../logging/log'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { IconButton } from '../../ui/IconButton'
import { Segmented } from '../../ui/Segmented'
import type { ConsoleController } from '../../workspace/store'

// 一个连上来的 Agent 一行（#266，决策记录 0018；#380 把权限挪进行内）：名字与摘要、三个预设一点就设好、展开后是六项资源的档位和工作区范围。
// 改的都是控制器的 setAgentGrant / removeAgent（只有界面能改，Agent 一侧没有这个入口）；从 Agent 的下一次调用起生效。
// 被拒过的 Agent，行里直接写缺哪项、给一个按钮开启：这代替「申请权限」的流程，变更仍是人点的。

// 函数：档位名现读，切语言后下一次渲染就是新的（不能在模块顶层取，那时取到的字以后不会变）。
const levelOptions = (): readonly (readonly [Level, string])[] => [
  ['deny', LEVEL_NAMES.deny],
  ['ask', LEVEL_NAMES.ask],
  ['allow', LEVEL_NAMES.allow],
]

export function AgentRow({ id, grant, controller }: { id: string; grant: AgentGrant; controller: ConsoleController }) {
  const { t } = useLingui()
  const describeScope = (): string =>
    grant.scope === 'all' ? t`全部工作区` : t`${plural(grant.scope.length, { other: '# 个工作区' })}`
  const [expanded, setExpanded] = useState(false)
  const entries = useSyncExternalStore(log.subscribe, log.entries, log.entries)
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  const nameOf = useWorkspaceName()
  const denials = summarizeDenials(entries, id, grant)
  const preset = presetOf(grant.levels)
  // 刚连上来、还没设过的 Agent 是默认档（只能读界面状态），不属于三个预设里任何一个：直接说是默认，别写成「自定义」。
  const untouched = RESOURCES.every((resource) => grant.levels[resource] === DEFAULT_LEVELS[resource])
  const set = (resource: Resource, level: Level) => controller.setAgentGrant(id, { levels: { [resource]: level } })
  const scope = grant.scope
  const scoped = scope !== 'all'
  const hasHint = denials.resources.length > 0 || denials.scope > 0

  return (
    <li className="kc-agent-row">
      <div role="group" aria-label={t`${grant.name} 的权限`}>
        <div className="kc-agent-row-head">
          <Bot aria-hidden="true" />
          <span className="kc-agent-row-name">
            <b>{grant.name}</b>
            <small>
              {AGENT_KIND_NAMES[grant.kind]} · {describeScope()}
              {preset === null && (untouched ? t` · 默认只能读界面` : t` · 自定义权限`)}
            </small>
          </span>
          {denials.total > 0 && (
            <span
              className="kc-agent-row-denied"
              title={t({ message: '本次打开页面以来，这个 Agent 被拒绝的调用数', context: 'tooltip' })}
            >
              {t`${plural(denials.total, { other: '被拒 # 次' })}`}
            </span>
          )}
          <Segmented
            label={t`${grant.name} 的预设`}
            value={preset}
            options={PRESETS.map((item) => [item.id, item.name] as const)}
            onValue={(next) => {
              const target = PRESETS.find((item) => item.id === next)
              if (target) controller.setAgentGrant(id, { levels: target.levels })
            }}
          />
          <IconButton
            label={expanded ? t`收起 ${grant.name} 的权限` : t`展开 ${grant.name} 的权限`}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronDown className={expanded ? 'is-open' : undefined} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={t`删掉 ${grant.name}`}
            title={t({ message: '删掉它的登记：再连上来就是新的，只能读界面状态', context: 'tooltip' })}
            onClick={() => controller.removeAgent(id)}
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        </div>
        {hasHint && (
          <div className="kc-agent-hints">
            {denials.resources.map(({ resource, count }) => {
              const level = firstOpenLevel(resource)
              return (
                <div key={resource} className="kc-agent-hint">
                  <span>{t`${plural(count, { other: '刚才被拒 # 次' })}：没有「${RESOURCE_INFO[resource].name}」的权限`}</span>
                  <Button size="sm" onClick={() => set(resource, level)}>
                    {t`开为「${LEVEL_NAMES[level]}」`}
                  </Button>
                </div>
              )
            })}
            {denials.scope > 0 && (
              <div className="kc-agent-hint">
                <span>{t`${plural(denials.scope, { other: '刚才被拒 # 次' })}：目标不在它的工作区范围里`}</span>
                <Button size="sm" onClick={() => controller.setAgentGrant(id, { scope: 'all' })}>
                  {t`改为全部工作区`}
                </Button>
              </div>
            )}
          </div>
        )}
        {expanded && (
          <div className="kc-agent-body">
            {RESOURCES.map((resource) => {
              const info = RESOURCE_INFO[resource]
              const blocked = Object.fromEntries(
                levelOptions().flatMap(([level]) => {
                  const reason = levelBlockedReason(resource, level)
                  return reason === null ? [] : [[level, reason] as const]
                }),
              )
              return (
                <div className="kc-agent-line" key={resource}>
                  <span className="kc-agent-label">
                    <b>{info.name}</b>
                    <small>{info.note}</small>
                  </span>
                  <Segmented
                    label={t`${grant.name}：${info.name}`}
                    value={grant.levels[resource]}
                    options={levelOptions()}
                    disabled={blocked}
                    onValue={(next) => set(resource, next as Level)}
                  />
                </div>
              )
            })}
            <div className="kc-agent-line">
              <span className="kc-agent-label">
                <b>{t`工作区范围`}</b>
                <small>
                  {t({
                    message: '只管读界面状态和改面板；自选、提醒、台账、订单不分工作区，只看上面的档位',
                    context: 'tooltip',
                  })}
                </small>
              </span>
              <Segmented
                label={t`${grant.name} 的工作区范围`}
                value={scoped ? 'some' : 'all'}
                options={[
                  ['all', t`全部`],
                  ['some', t`指定`],
                ]}
                onValue={(next) =>
                  controller.setAgentGrant(id, {
                    scope: next === 'all' ? 'all' : [controller.activeWorkspace().id],
                  })
                }
              />
            </div>
            {scoped && (
              <div className="kc-agent-scope" role="group" aria-label={t`${grant.name} 能碰的工作区`}>
                {workspaces.map((workspace) => (
                  <Checkbox
                    key={workspace.id}
                    checked={scope.includes(workspace.id)}
                    onChange={(on) =>
                      controller.setAgentGrant(id, {
                        scope: on ? scope.concat(workspace.id) : scope.filter((item) => item !== workspace.id),
                      })
                    }
                  >
                    {nameOf(workspace)}
                  </Checkbox>
                ))}
                <small>{t({ message: '之后新建的工作区不在范围里，要在这里勾上', context: 'tooltip' })}</small>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
