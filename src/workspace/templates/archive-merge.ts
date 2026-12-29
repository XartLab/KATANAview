// SPDX-License-Identifier: AGPL-3.0-only
import {
  decodeWorkspaceState,
  serializeWorkspaceState,
  WORKSPACE_VERSION,
  type ConsoleWorkspace,
  type WorkspaceState,
} from '../model'

// 多个窗口共用一份存档（localStorage 里一个键）时，两个方向的合并规则（决策记录 0028）。纯函数，不碰存储。
// 一个窗口只拥有它持有的那几个工作区（Web Locks，见 window-locks.ts）；别的工作区是别的窗口在改，这边只能收、不能盖。
//
// 参照：TradingView 桌面版一个窗口对应一个图表布局，布局存在账户里、各窗口独立改（行为参照，不涉及它的实现）；
// 合并的思路是常见的「基于最新版本重放自己的改动」，不是整份覆盖。

/**
 * 收到别的窗口写的存档：别的工作区照收（增、删、改名、排序、内容都以收到的为准），本窗口持有的工作区内容以本地为准。
 * 持有的工作区名字例外取收到的（别的窗口可以给它改名，工作区的增删改名照常同步）。
 * 本窗口持有、收到的存档里却没有的（别的窗口刚删，或它写的时候没读到我们刚建的）留着，按本地的位置放回去；
 * 窗口自己当前在看的工作区（activeWorkspaceId）永远是本地的，不被别的窗口带走。
 */
/**
 * 本窗口持有的工作区，别处的改动只认名字（含自动名标记）这一组；布局、同步开关等以持有者为准，存档里的
 * 旧副本不往回盖。known 是本窗口上次从别处见到的样子：别处改过、自己（mine）没改过才用别处的 saved。
 * 试穿前的那份快照自己没改过，用 adoptName(base, base, saved) 跟上别处。
 */
export function adoptName(known: ConsoleWorkspace, mine: ConsoleWorkspace, saved: ConsoleWorkspace): ConsoleWorkspace {
  const named = ({ name, autoName }: ConsoleWorkspace) => JSON.stringify([name, autoName])
  if (named(saved) === named(known) || named(mine) !== named(known) || named(saved) === named(mine)) return mine
  const { autoName: _own, ...rest } = mine
  return { ...rest, name: saved.name, ...(saved.autoName ? { autoName: saved.autoName } : {}) }
}

export function mergeIncoming(
  local: WorkspaceState,
  received: WorkspaceState,
  held: ReadonlySet<string>,
  // 试穿中的工作区在试穿前的样子：存档里写的是它，名字要跟它比才知道谁改过。
  trialBase?: ConsoleWorkspace,
): WorkspaceState {
  const mine = new Map(local.workspaces.map((workspace) => [workspace.id, workspace]))
  const workspaces: ConsoleWorkspace[] = received.workspaces.map((workspace) => {
    const own = held.has(workspace.id) ? mine.get(workspace.id) : undefined
    if (!own) return workspace
    return adoptName(trialBase?.id === workspace.id ? trialBase : own, own, workspace)
  })
  const present = new Set(workspaces.map((workspace) => workspace.id))
  local.workspaces.forEach((workspace, index) => {
    if (!held.has(workspace.id) || present.has(workspace.id)) return
    workspaces.splice(Math.min(index, workspaces.length), 0, workspace)
  })
  const has = (id: string) => workspaces.some((workspace) => workspace.id === id)
  const activeWorkspaceId = has(local.activeWorkspaceId)
    ? local.activeWorkspaceId
    : has(received.activeWorkspaceId)
      ? received.activeWorkspaceId
      : workspaces[0].id
  return { version: WORKSPACE_VERSION, activeWorkspaceId, workspaces }
}

/**
 * 写存档：不拿本地的整份去盖，而是把「这一次改了什么」放到存储里最新的那一份上。
 * previous、next 是这次修改前后的本地状态；工作区没变的（同一个对象）一律不写，所以别的窗口刚写进去的改动不会被这一次写盖掉。
 * - 本地删掉的（previous 有、next 没有）从最新存档里删掉；
 * - 本地改了或新建的（对象不同）换进去（新建的放最后，工作区都是追加的）；
 * - 本地调过顺序才按本地的顺序排，别的窗口新加的排在后面；
 * - 窗口当前在看的工作区只在这次改过时才写进存档（存档里那个是「最近切到的」，用来在没指定工作区时打开）。
 * fresh 是 null（存储里没有或读不出来）就是写 next 本身。
 */
export function mergeOutgoing(
  fresh: WorkspaceState | null,
  previous: WorkspaceState,
  next: WorkspaceState,
): WorkspaceState {
  if (!fresh) return next
  const before = new Map(previous.workspaces.map((workspace) => [workspace.id, workspace]))
  const after = new Set(next.workspaces.map((workspace) => workspace.id))
  let workspaces = fresh.workspaces.filter((workspace) => !before.has(workspace.id) || after.has(workspace.id))
  for (const workspace of next.workspaces) {
    if (before.get(workspace.id) === workspace) continue
    const index = workspaces.findIndex((item) => item.id === workspace.id)
    if (index >= 0) workspaces[index] = workspace
    else workspaces.push(workspace)
  }
  const common = (ids: string[], other: Map<string, unknown> | Set<string>) => ids.filter((id) => other.has(id))
  const nextIds = next.workspaces.map((workspace) => workspace.id)
  const reordered =
    common(
      previous.workspaces.map((workspace) => workspace.id),
      after,
    ).join('\n') !== common(nextIds, before).join('\n')
  if (reordered) {
    const rank = new Map(nextIds.map((id, index) => [id, index]))
    workspaces = workspaces
      .map((workspace, index) => ({ workspace, rank: rank.get(workspace.id) ?? nextIds.length + index }))
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.workspace)
  }
  if (workspaces.length === 0) return next
  const wanted =
    next.activeWorkspaceId !== previous.activeWorkspaceId ? next.activeWorkspaceId : fresh.activeWorkspaceId
  const activeWorkspaceId = workspaces.some((workspace) => workspace.id === wanted) ? wanted : workspaces[0].id
  return { version: WORKSPACE_VERSION, activeWorkspaceId, workspaces }
}

/**
 * 收到的存档里，本窗口持有的工作区是不是本地的样子（名字不算，名字取别人的）。不是，说明两边几乎同时写、对方读到的不是最新，
 * 要把本地的写回去。比较前两边都过一遍解码，免得同样的内容只因为键的顺序不同就被当成不一样，两个窗口来回改写。
 */
export function heldDiffers(local: WorkspaceState, received: WorkspaceState, held: ReadonlySet<string>): boolean {
  const normalized = (workspace: ConsoleWorkspace): string | null => {
    const state = decodeWorkspaceState(
      serializeWorkspaceState({ version: WORKSPACE_VERSION, activeWorkspaceId: workspace.id, workspaces: [workspace] }),
    )
    return state ? JSON.stringify(state.workspaces[0]) : null
  }
  const theirs = new Map(received.workspaces.map((workspace) => [workspace.id, workspace]))
  return local.workspaces.some((workspace) => {
    if (!held.has(workspace.id)) return false
    const other = theirs.get(workspace.id)
    return !other || normalized({ ...workspace, name: other.name }) !== JSON.stringify(other)
  })
}
