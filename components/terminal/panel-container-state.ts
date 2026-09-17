// PanelContainer（Tab 组容器）数据模型：RGL 网格的每个 item 对应一个容器，
// 容器内堆叠若干 PanelInstance（tab 栈），同一时刻只渲染 activeId 指向的那个实例。
// 定案见 docs/ux/atas-capture/workspace-layout.md 第 7 节；壳 = 演进现有 RGL，不引入 Dockview。

export type { ContainerState } from '@/lib/workspace-model'

/** 生成新容器 id：`ct-${timestamp}-${随机后缀}`，避免同一 tick 内并发调用碰撞 */
export function newContainerId(): string {
  return `ct-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

/** 生成新面板实例 id：`${type}-${timestamp}-${随机后缀}`，支持 multiInstance 面板同 type 多份 */
export function newInstanceId(type: string): string {
  return `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}
