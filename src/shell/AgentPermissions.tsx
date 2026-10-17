// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { Bot, ChevronDown, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { summarizeDenials } from '../connections/agent-denials'
import {
  AGENT_KIND_NAMES,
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
} from '../connections/agent-permissions'
import { log } from '../logging/log'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { IconButton } from '../ui/IconButton'
import { Segmented } from '../ui/Segmented'
import type { ConsoleController } from '../workspace/store'

// 连接窗里的 Agent 权限（#266，决策记录 0018）：每个连上来过的 Agent 一行，展开后设六项资源的档位和工作区范围。
// 改的都是控制器的 setAgentGrant / removeAgent（只有界面能改，Agent 一侧没有这个入口）；从 Agent 的下一次调用起生效。
// 被拒过的 Agent，行里直接写缺哪项、给一个按钮开启：这代替「申请权限」的流程，变更仍是人点的。

const LEVEL_OPTIONS: readonly (readonly [Level, string])[] = [
  ['deny', LEVEL_NAMES.deny],
  ['ask', LEVEL_NAMES.ask],
  ['allow', LEVEL_NAMES.allow],
]

function describeScope(grant: AgentGrant): string {
  return grant.scope === 'all' ? '全部工作区' : `${grant.scope.length} 个工作区`
}

function AgentRow({ id, grant, controller }: { id: string; grant: AgentGrant; controller: ConsoleController }) {
  const [expanded, setExpanded] = useState(false)
  const entries = useSyncExternalStore(log.subscribe, log.entries, log.entries)
  const workspaces = useSelector(controller.store, (state) => state.workspace.workspaces)
  const denials = summarizeDenials(entries, id, grant)
  const preset = presetOf(grant.levels)
  const presetName = PRESETS.find((item) => item.id === preset)?.name ?? '自定义'
  const set = (resource: Resource, level: Level) => controller.setAgentGrant(id, { levels: { [resource]: level } })
  const scope = grant.scope
  const scoped = scope !== 'all'
  const hasHint = denials.resources.length > 0 || denials.scope > 0

  return (
    <div className="kc-agent-perm" role="group" aria-label={`${grant.name} 的权限`}>
      <div className="kc-agent-perm-head">
        <Bot aria-hidden="true" />
        <span className="kc-agent-perm-name">
          <b>{grant.name}</b>
          <small>
            {AGENT_KIND_NAMES[grant.kind]} · {presetName} · {describeScope(grant)}
          </small>
        </span>
        {denials.total > 0 && (
          <span className="kc-agent-perm-denied" title="本次打开页面以来，这个 Agent 被拒绝的调用数">
            被拒 {denials.total} 次
          </span>
        )}
        <IconButton
          label={`${expanded ? '收起' : '展开'} ${grant.name} 的权限`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown className={expanded ? 'is-open' : undefined} aria-hidden="true" />
        </IconButton>
        <IconButton
          label={`删掉 ${grant.name}`}
          title="删掉它的登记：再连上来就是新的，只能读界面状态"
          onClick={() => controller.removeAgent(id)}
        >
          <Trash2 aria-hidden="true" />
        </IconButton>
      </div>
      {hasHint && (
        <div className="kc-agent-perm-hints">
          {denials.resources.map(({ resource, count }) => {
            const level = firstOpenLevel(resource)
            return (
              <div key={resource} className="kc-agent-perm-hint">
                <span>
                  刚才被拒 {count} 次：没有「{RESOURCE_INFO[resource].name}」的权限
                </span>
                <Button size="sm" onClick={() => set(resource, level)}>
                  开为「{LEVEL_NAMES[level]}」
                </Button>
              </div>
            )
          })}
          {denials.scope > 0 && (
            <div className="kc-agent-perm-hint">
              <span>刚才被拒 {denials.scope} 次：目标不在它的工作区范围里</span>
              <Button size="sm" onClick={() => controller.setAgentGrant(id, { scope: 'all' })}>
                改为全部工作区
              </Button>
            </div>
          )}
        </div>
      )}
      {expanded && (
        <div className="kc-agent-perm-body">
          <div className="kc-agent-perm-line">
            <span className="kc-agent-perm-label">
              <b>预设</b>
              <small>把六项一次填好</small>
            </span>
            <Segmented
              label={`${grant.name} 的预设`}
              value={preset}
              options={PRESETS.map((item) => [item.id, item.name] as const)}
              onValue={(next) => {
                const target = PRESETS.find((item) => item.id === next)
                if (target) controller.setAgentGrant(id, { levels: target.levels })
              }}
            />
          </div>
          {RESOURCES.map((resource) => {
            const info = RESOURCE_INFO[resource]
            const blocked = Object.fromEntries(
              LEVEL_OPTIONS.flatMap(([level]) => {
                const reason = levelBlockedReason(resource, level)
                return reason === null ? [] : [[level, reason] as const]
              }),
            )
            return (
              <div className="kc-agent-perm-line" key={resource}>
                <span className="kc-agent-perm-label">
                  <b>{info.name}</b>
                  <small>{info.note}</small>
                </span>
                <Segmented
                  label={`${grant.name}：${info.name}`}
                  value={grant.levels[resource]}
                  options={LEVEL_OPTIONS}
                  disabled={blocked}
                  onValue={(next) => set(resource, next as Level)}
                />
              </div>
            )
          })}
          <div className="kc-agent-perm-line">
            <span className="kc-agent-perm-label">
              <b>工作区范围</b>
              <small>只管读界面状态和改面板；自选、告警、台账、订单不分工作区，只看上面的档位</small>
            </span>
            <Segmented
              label={`${grant.name} 的工作区范围`}
              value={scoped ? 'some' : 'all'}
              options={[
                ['all', '全部'],
                ['some', '指定'],
              ]}
              onValue={(next) =>
                controller.setAgentGrant(id, {
                  scope: next === 'all' ? 'all' : [controller.activeWorkspace().id],
                })
              }
            />
          </div>
          {scoped && (
            <div className="kc-agent-perm-scope" role="group" aria-label={`${grant.name} 能碰的工作区`}>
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
                  {workspace.name}
                </Checkbox>
              ))}
              <small>之后新建的工作区不在范围里，要在这里勾上</small>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function AgentPermissions({ controller }: { controller: ConsoleController }) {
  const agents = useSelector(controller.store, (state) => state.prefs.agentPermissions.agents)
  const rows = Object.entries(agents).sort(([, a], [, b]) => a.createdAt - b.createdAt)
  return (
    <section className="kc-agent-perms" aria-label="Agent 权限">
      <h3 className="k-label">Agent 权限</h3>
      {rows.length === 0 ? (
        <p className="k-help">
          还没有 Agent 连上来过。Agent 经 window.katana.connect
          报上名字后会出现在这里，默认只能读界面状态；订单和台账补录永远要人确认。
        </p>
      ) : (
        rows.map(([id, grant]) => <AgentRow key={id} id={id} grant={grant} controller={controller} />)
      )}
    </section>
  )
}
