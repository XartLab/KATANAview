"use client";

// PanelContainer（Tab 组容器）：RGL 的每个 item 对应一个此组件的实例。
// 容器带一行高 tab 条，内堆叠若干 PanelInstance；同一时刻只渲染 activeId 指向的那个实例。
// v1 tab 操作走菜单（面板菜单/tab context）：本格新增 tab / 移到其他容器 / 拆出新容器。
// 自由拖拽停靠手感后置（deferred，见 docs/ux/atas-capture/workspace-layout.md 第 7 节）。

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Menu } from "@base-ui/react/menu";
import { createPortal } from "react-dom";
import { ErrorBoundary } from "@/components/error-boundary";
import {
  PANEL_META,
  QUOTE_BOUND_TYPES,
  renderPanel,
  type PanelContext,
  type PanelInstance,
  type PanelType,
} from "./panel-registry";
import type { ContainerState } from "./panel-container-state";
import { cycleGroup, resolveInstanceSymbol } from "./link-groups";
import { panelSourceLabel } from "@/lib/panel-spec";
import { TerminalStatus } from "./terminal-status";
import { TerminalPanelTabs } from "./terminal-panel-header";
import { DockedPanelChromeProvider } from "./panel-chrome";

// 联动组色点标签（issue #7 面板头部 UI）：ATAS 式 🔴A 🔵B 🟢C 🟡D，独立面板灰点。
// 颜色走 CSS 变量（app/globals.css --link-group-a/b/c/d/independent），不同主题各自取色，
// 与 --term-up/--term-down 的既有做法一致——本文件只负责挂 class，不硬编颜色值。
const GROUP_LABEL: Record<"A" | "B" | "C" | "D", string> = { A: "A", B: "B", C: "C", D: "D" };
function groupDotClassName(group: PanelInstance["group"]): string {
  return group === null
    ? "pc-group-dot pc-group-dot-independent"
    : `pc-group-dot pc-group-dot-${group.toLowerCase()}`;
}

// 弹出菜单用 portal 挂到 document.body，锚点位置按触发按钮的 getBoundingClientRect 计算。
// 原因：容器所在的 .grid-panel 设了 overflow:hidden（RGL 拖拽/缩放时裁切溢出内容用），
// 若菜单就地渲染在容器内部，矮容器（如某些模板里 h:3 的整行细条面板）会把菜单裁掉一截——
// 真实 bug，2026-07-04 live QA 发现。portal 逃逸出裁切祖先即可，不改动 RGL 本身的 overflow 规则。
function AnchoredPopover({
  anchorRef,
  onRequestClose,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>;
  onRequestClose: () => void;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    setPos({ top: rect.bottom + 2, left: rect.left });
  }, [anchorRef]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onRequestClose();
    }
    // 延后一 tick：避免捕获到"打开菜单"这次点击自身冒泡（沿用 panel-toggle-menu.tsx 的既有套路）
    const timer = setTimeout(() => document.addEventListener("mousedown", onDocClick), 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDocClick);
    };
  }, [anchorRef, onRequestClose]);

  if (!pos) return null;
  return createPortal(
    <div
      ref={popoverRef}
      className="pc-popover no-drag"
      style={{ position: "fixed", top: pos.top, left: pos.left }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function PanelContainer({
  container,
  instances,
  allContainers,
  allPanels,
  ctx,
  onSetActiveTab,
  onCloseTab,
  onAddTab,
  onMoveTab,
  onSplitTab,
  onConfigChange,
  onChangeGroup,
  onSetGroupQuote,
  onPinSymbol,
}: {
  container: ContainerState;
  /** 本容器内成员实例，按 memberIds 顺序展开（仅此容器的） */
  instances: PanelInstance[];
  /** 全部容器（用于"移到其他容器"子菜单列出候选目标，排除自身） */
  allContainers: ContainerState[];
  /** 全部工作区的面板实例（跨容器）——"移到其他容器"子菜单要显示目标容器当前激活 tab 的标签，
   * 而 instances 只包含本容器成员，解析别的容器的 activeId 必须查全量列表 */
  allPanels: PanelInstance[];
  ctx: PanelContext;
  onSetActiveTab: (containerId: string, instanceId: string) => void;
  onCloseTab: (instanceId: string) => void;
  onAddTab: (containerId: string, type: PanelType) => void;
  onMoveTab: (instanceId: string, targetContainerId: string) => void;
  onSplitTab: (instanceId: string) => void;
  /** 面板设置抽屉写回（issue #19）：settings:[] 的面板永远不会调用它，可选 prop 保持向后兼容 */
  onConfigChange?: (instanceId: string, config: Record<string, unknown>) => void;
  /** 面板头部组色点点击换组（issue #7）；未传入（旧调用方/测试）时组徽章退化为不可点 */
  onChangeGroup?: (instanceId: string, nextGroup: PanelInstance["group"]) => void;
  /** 面板头部品种点击换品种——面板属于 A/B/C/D 组时广播给整组 */
  onSetGroupQuote?: (group: "A" | "B" | "C" | "D", symbol: string) => void;
  /** 面板头部品种点击换品种——面板独立（group:null）时只钉自己 */
  onPinSymbol?: (instanceId: string, symbol: string) => void;
}) {
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [symbolPickerOpen, setSymbolPickerOpen] = useState(false);
  const symbolBtnRef = useRef<HTMLButtonElement>(null);
  // 容器头 slot 节点：面板实例把自己独有的 header 内容 portal 进来（tasks.md:28）。
  // 用 state 而非 ref，才能在节点挂载后触发一次重渲染让 portal 生效。
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const dockedChrome = useMemo(() => ({ slot: headerSlot }), [headerSlot]);
  // roving tabindex：tablist/panel 双向关联 + 用 ref Map 把焦点交给指定 tab。
  // tablistId / panelId 由 useId 生成，跨容器唯一（同一页里多个 PanelContainer 各拿一份）。
  // ref 用 instance.id 作 key（不是数组 index），原因是关闭/移动后 index 会重排，
  // 但 DOM 节点和 instance 的对应关系由 instance.id 决定 —— 这样关闭后能可靠判断
  // "上次聚焦的那个 tab 还在不在"。
  const tablistId = useId();
  const panelId = `${tablistId}-panel`;
  const tabRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  // focusStabilityKey：在受控实例变化（关闭/移动/split 后父容器重派发）时
  // 把焦点重新路由到当前 active tab 上，避免焦点被弹回 <body>。
  const focusStabilityKey = useRef<string | null>(null);
  const lastFocusedIdRef = useRef<string | null>(null);

  const focusTab = useCallback((instanceId: string) => {
    const node = tabRefs.current.get(instanceId);
    if (node) node.focus();
  }, []);

  // 当实例列表发生变化（关闭 / 移动 / 拆出新容器），把焦点交给当前 active tab。
  // 仅在 instances 数组引用发生变化时触发，避免聚焦干扰用户的正常键盘巡航。
  const instanceIds = instances.map((i) => i.id).join("|");
  const activeInstance = instances.find((i) => i.id === container.activeId) ?? instances[0];
  const otherContainers = useMemo(
    () => allContainers.filter((c) => c.id !== container.id),
    [allContainers, container.id],
  );
  useEffect(() => {
    // 只在 instances 变化时判定；同一实例集合不重复触发。
    if (focusStabilityKey.current === instanceIds) return;
    focusStabilityKey.current = instanceIds;
    if (!activeInstance) return;

    // 焦点归属由 tab 的 onFocus 记录（lastFocusedIdRef）。这个容器从未持有过焦点
    // （首屏 mount、后台容器被增删 tab）就绝不接管——否则 14 个容器依次 focus()
    // 会把工作区滚到最后一个容器处，用户打开页面就不在主图上。
    const lastFocusedId = lastFocusedIdRef.current;
    if (lastFocusedId === null) return;

    const activeNode = tabRefs.current.get(activeInstance.id);
    if (!activeNode) return;

    // 恢复条件（二选一）：
    //  - 焦点此刻仍在本 tablist 内（受控重派发后保持稳定）；
    //  - 曾聚焦的 tab 已被关闭/移走且焦点因此掉回 <body>。用户已主动把焦点移到
    //    别处（activeElement 非 body）时不抢。
    const lastFocusedNode = tabRefs.current.get(lastFocusedId);
    const lostPrevious = lastFocusedNode === undefined;
    const focusedStillInTablist = Array.from(tabRefs.current.values()).some(
      (node) => node === document.activeElement,
    );
    if (focusedStillInTablist || (lostPrevious && document.activeElement === document.body)) {
      activeNode.focus();
    }
  }, [instanceIds, activeInstance]);

  if (!activeInstance) {
    // 容器空态：正常情况下容器为空会被上层收编逻辑立即移除，此处仅作防御性兜底
    return (
      <div className="panel-container">
        <div className="pc-empty md-typescale-body-small">空容器</div>
      </div>
    );
  }

  const activeMeta = PANEL_META[activeInstance.type];
  const activeIsQuoteBound = QUOTE_BOUND_TYPES[activeInstance.type] === true;
  const activeSymbol = activeIsQuoteBound
    ? resolveInstanceSymbol(activeInstance, ctx.groupQuotes, ctx.quotes[0]?.symbol ?? "")
    : null;

  return (
    <div className="panel-container">
      {/* tasks.md:28 / design.md:43 — 唯一一行 28px 容器头。tablist 只拥有 tab 本身；
          新增、联动组/品种、以及面板投递进来的状态/溯源/设置都是 header 的兄弟节点。 */}
      <header className="pc-header panel-drag-handle">
        <TerminalPanelTabs>
          {instances.map((inst, idx) => (
            <PanelTab
              key={inst.id}
              inst={inst}
              active={inst.id === container.activeId}
              index={idx}
              total={instances.length}
              tabId={`${tablistId}-tab-${inst.id}`}
              panelId={panelId}
              tabRef={(node) => {
                if (node) tabRefs.current.set(inst.id, node);
                else tabRefs.current.delete(inst.id);
              }}
              onFocus={() => {
                lastFocusedIdRef.current = inst.id;
              }}
              canSplit={instances.length > 1}
              otherContainers={otherContainers}
              allPanels={allPanels}
              menuOpen={menuOpenFor === inst.id}
              onOpenMenu={() => {
                setMenuOpenFor((current) => (current === inst.id ? null : inst.id));
                setAddMenuOpen(false);
                setSymbolPickerOpen(false);
              }}
              onCloseMenu={() =>
                setMenuOpenFor((current) => (current === inst.id ? null : current))
              }
              onActivate={() => onSetActiveTab(container.id, inst.id)}
              onClose={() => onCloseTab(inst.id)}
              onMoveTo={(targetId) => {
                onMoveTab(inst.id, targetId);
                setMenuOpenFor(null);
              }}
              onSplit={() => {
                onSplitTab(inst.id);
                setMenuOpenFor(null);
              }}
              onFocusTab={(targetIndex) => {
                const targetInst = instances[targetIndex];
                if (targetInst) focusTab(targetInst.id);
              }}
            />
          ))}
        </TerminalPanelTabs>
        <div className="pc-tab-add">
          <Menu.Root
            open={addMenuOpen}
            onOpenChange={(open) => {
              setAddMenuOpen(open);
              if (open) {
                setMenuOpenFor(null);
                setSymbolPickerOpen(false);
              }
            }}
          >
            <Menu.Trigger
              className="pc-tab-add-btn no-drag"
              aria-label="新增标签页"
              aria-haspopup="menu"
            >
              <md-icon aria-hidden="true">add</md-icon>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner sideOffset={4}>
                <Menu.Popup className="pc-popover pc-modern-menu">
                  <AddTabMenu
                    onPick={(type) => {
                      onAddTab(container.id, type);
                      setAddMenuOpen(false);
                    }}
                  />
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
        {activeIsQuoteBound && activeSymbol !== null && (
          <div className="pc-group-badge no-drag">
            <button
              type="button"
              className={groupDotClassName(activeInstance.group)}
              aria-label={
                activeInstance.group === null
                  ? "独立面板：点击加入联动组 A"
                  : `联动组 ${GROUP_LABEL[activeInstance.group]}：点击切换`
              }
              title={
                activeInstance.group === null
                  ? "独立"
                  : `联动组 ${GROUP_LABEL[activeInstance.group]}`
              }
              onClick={(e) => {
                e.stopPropagation();
                onChangeGroup?.(activeInstance.id, cycleGroup(activeInstance.group));
              }}
            />
            <button
              ref={symbolBtnRef}
              type="button"
              className="pc-group-symbol num"
              aria-label={`当前品种：${activeSymbol}，点击切换`}
              aria-haspopup="listbox"
              onClick={(e) => {
                e.stopPropagation();
                setSymbolPickerOpen((v) => !v);
                setMenuOpenFor(null);
              }}
            >
              {activeSymbol}
            </button>
            {symbolPickerOpen && (
              <AnchoredPopover
                anchorRef={symbolBtnRef}
                onRequestClose={() => setSymbolPickerOpen(false)}
              >
                <SymbolPickerMenu
                  quotes={ctx.quotes}
                  activeSymbol={activeSymbol}
                  onPick={(symbol) => {
                    if (activeInstance.group === null) {
                      onPinSymbol?.(activeInstance.id, symbol);
                    } else {
                      onSetGroupQuote?.(activeInstance.group, symbol);
                    }
                    setSymbolPickerOpen(false);
                  }}
                />
              </AnchoredPopover>
            )}
          </div>
        )}
        {/* 面板数据来源（溯源入口）归容器头，不再以浮层压在面板正文上（tasks.md:28）。
            D-001 只要求 fixture/数据源身份恒可见；lane tier / transport 是工程诊断口径，
            不进用户界面（含无障碍名）——排查走 PANEL_META / evidence。 */}
        <TerminalStatus
          status={activeMeta.lane.mode}
          label={panelSourceLabel(activeMeta.lane.mode)}
          className="kd-lane-badge num"
          ariaLabel={`面板数据来源：${panelSourceLabel(activeMeta.lane.mode)}`}
        />
        {/* 面板实例独有的 header 内容（含 D-001 恒可见的 fixture/数据源徽章）投递到此 */}
        <div className="pc-header-slot" ref={setHeaderSlot} />
      </header>
      <div
        id={panelId}
        className="pc-body"
        role="tabpanel"
        aria-labelledby={`${tablistId}-tab-${container.activeId}`}
        tabIndex={0}
      >
        <DockedPanelChromeProvider value={dockedChrome}>
          <ErrorBoundary label={activeMeta.label}>
            {renderPanel(activeInstance, ctx, () => onCloseTab(activeInstance.id), onConfigChange)}
          </ErrorBoundary>
        </DockedPanelChromeProvider>
      </div>
    </div>
  );
}
// 单个 tab：标签 + 关闭 + Base UI 菜单（移到其他容器子菜单 / 拆出新容器）。
// 拆成独立组件是为了让每个 tab 维持自己的菜单开关状态，并让父容器按实例隔离关闭回调。
//
// roving tabindex（tasks.md:35）：同时只有 active tab `tabIndex=0`，其余 `-1`。
// ← → 切换、Home/End 跳首尾、关闭/移动后焦点稳定（不弹回 body）由父容器暴露的
// onFocusTab(index) 回调统一处理（焦点仍交给浏览器默认 tab 序列外的方式）。
function PanelTab({
  inst,
  active,
  index,
  total,
  tabId,
  panelId,
  tabRef,
  canSplit,
  otherContainers,
  allPanels,
  menuOpen,
  onOpenMenu,
  onCloseMenu,
  onActivate,
  onClose,
  onMoveTo,
  onSplit,
  onFocusTab,
  onFocus,
}: {
  inst: PanelInstance;
  active: boolean;
  /** 当前 tab 在 tablist 中的位置，从 0 开始。用于 ←/→/Home/End 计算下一目标。 */
  index: number;
  /** tablist 总长度。Home/End 边界保护。 */
  total: number;
  /** 自身 DOM id，tabpanel 用 aria-labelledby 反向引用。 */
  tabId: string;
  /** 关联的 tabpanel（容器体）DOM id，tab 通过 aria-controls 关联。 */
  panelId: string;
  /** 由父容器传入的 ref setter，把本 tab 的 DOM 节点收集进 ref 数组供 roving 使用。 */
  tabRef: (node: HTMLDivElement | null) => void;
  canSplit: boolean;
  otherContainers: ContainerState[];
  allPanels: PanelInstance[];
  menuOpen: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onActivate: () => void;
  onClose: () => void;
  onMoveTo: (targetContainerId: string) => void;
  onSplit: () => void;
  /** 由父容器提供：把焦点交给指定位置的 tab（roving 行为）。 */
  onFocusTab: (index: number) => void;
  /** 本 tab 复合项（含内部关闭/菜单按钮）获得焦点时通知父容器，据此判断"该容器是否曾持有焦点"。 */
  onFocus: () => void;
}) {
  const [moveSubmenuOpen, setMoveSubmenuOpen] = useState(false);
  const meta = PANEL_META[inst.type];

  function handleKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    // 焦点在内部子元素（关闭按钮、菜单按钮等）时，键盘事件交给它们处理
    if (e.currentTarget !== e.target) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onActivate();
      return;
    }
    let target = index;
    if (e.key === "ArrowRight") target = (index + 1) % total;
    else if (e.key === "ArrowLeft") target = (index - 1 + total) % total;
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = total - 1;
    else return;
    e.preventDefault();
    onFocusTab(target);
  }

  return (
    <div
      id={tabId}
      ref={tabRef}
      className={`pc-tab no-drag${active ? " pc-tab-active" : ""}`}
      role="tab"
      aria-selected={active}
      aria-controls={panelId}
      tabIndex={active ? 0 : -1}
      onClick={onActivate}
      onKeyDown={handleKey}
      // React onFocus 冒泡：tab 自身或其内部关闭/菜单按钮获焦都算"该容器持有焦点"，
      // 否则鼠标点关闭按钮（tab 本身从未聚焦）后焦点会掉回 <body> 而不恢复。
      onFocus={onFocus}
    >
      <md-icon aria-hidden="true">{meta.icon}</md-icon>
      <span className="pc-tab-label">{meta.label}</span>
      <button
        type="button"
        className="pc-tab-close"
        aria-label={`关闭标签页：${meta.label}`}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        <md-icon aria-hidden="true">close</md-icon>
      </button>
      <Menu.Root
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) onOpenMenu();
          else {
            setMoveSubmenuOpen(false);
            onCloseMenu();
          }
        }}
      >
        <Menu.Trigger
          type="button"
          className="pc-tab-menu-btn"
          aria-label={`标签页菜单：${meta.label}`}
          aria-haspopup="menu"
          onClick={(e) => e.stopPropagation()}
        >
          <md-icon aria-hidden="true">more_vert</md-icon>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={4}>
            <Menu.Popup className="pc-popover pc-modern-menu">
              <div className="pc-tab-menu-inner">
                <Menu.SubmenuRoot open={moveSubmenuOpen} onOpenChange={setMoveSubmenuOpen}>
                  <Menu.SubmenuTrigger
                    className="pc-tab-menu-item"
                    // tasks.md:38：不可用原因必须可见（此前只在 aria-label/title 里）。
                    // 但交互禁用仍交给 Base UI 的 disabled —— aria-disabled 拦不住
                    // SubmenuTrigger 的 click / hover / ArrowRight 三条打开路径。
                    disabled={otherContainers.length === 0}
                    aria-label={
                      otherContainers.length === 0
                        ? "移到其他容器（不可用：当前只有这一个容器）"
                        : "移到其他容器"
                    }
                  >
                    <md-icon aria-hidden="true">drive_file_move</md-icon>
                    <span>移到其他容器</span>
                    {otherContainers.length === 0 ? (
                      <span className="pc-menu-reason md-typescale-label-small" aria-hidden="true">
                        仅此一个容器
                      </span>
                    ) : (
                      <md-icon aria-hidden="true" className="pc-menu-caret">
                        chevron_right
                      </md-icon>
                    )}
                  </Menu.SubmenuTrigger>
                  <Menu.Portal>
                    <Menu.Positioner side="right" align="start" sideOffset={4}>
                      <Menu.Popup className="pc-tab-menu-inner">
                        {otherContainers.length === 0 ? (
                          <div className="pc-tab-menu-empty md-typescale-body-small">
                            无其他容器
                          </div>
                        ) : (
                          otherContainers.map((target) => (
                            <Menu.Item
                              key={target.id}
                              className="pc-tab-menu-item"
                              onClick={(e) => {
                                e.stopPropagation();
                                onMoveTo(target.id);
                              }}
                            >
                              <md-icon aria-hidden="true">tab</md-icon>
                              <span>
                                {PANEL_META[
                                  allPanels.find((i) => i.id === target.activeId)?.type as PanelType
                                ]?.label ?? target.id}
                              </span>
                            </Menu.Item>
                          ))
                        )}
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.SubmenuRoot>
                <Menu.Item
                  className="pc-tab-menu-item"
                  disabled={!canSplit}
                  aria-label={canSplit ? "拆出新容器" : "拆出新容器（不可用：只有一个标签页）"}
                  title={canSplit ? undefined : "只有一个标签页，无法拆分"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSplit();
                  }}
                >
                  <md-icon aria-hidden="true">open_in_new</md-icon>
                  <span>拆出新容器</span>
                </Menu.Item>
              </div>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

// "+"新增 tab 子菜单：复用 PANEL_META 派生的全部面板类型列表；本片不做分类/搜索（沿用 panel-toggle-menu 的分类逃生舱）
function AddTabMenu({ onPick }: { onPick: (type: PanelType) => void }) {
  const types = useMemo(() => Object.keys(PANEL_META) as PanelType[], []);
  return (
    <div className="pc-add-menu-inner" role="menu" aria-label="新增标签页">
      {types.map((t) => (
        <Menu.Item
          key={t}
          className="pc-tab-menu-item"
          onClick={(e) => {
            e.stopPropagation();
            onPick(t);
          }}
        >
          <span>{PANEL_META[t].label}</span>
        </Menu.Item>
      ))}
    </div>
  );
}

// 面板头部品种切换子菜单（issue #7）：v1 不做搜索框，直接列出当前工作区宇宙内全部标的
// （沿用 AddTabMenu 的"小而直"套路）；列表较长时靠 .pc-tab-submenu 已有的 overflow 滚动兜底。
function SymbolPickerMenu({
  quotes,
  activeSymbol,
  onPick,
}: {
  quotes: PanelContext["quotes"];
  activeSymbol: string;
  onPick: (symbol: string) => void;
}) {
  return (
    <div className="pc-add-menu-inner" role="listbox" aria-label="切换品种">
      {quotes.map((q) => (
        <button
          key={q.symbol}
          type="button"
          className="pc-tab-menu-item"
          role="option"
          aria-selected={q.symbol === activeSymbol}
          onClick={(e) => {
            e.stopPropagation();
            onPick(q.symbol);
          }}
        >
          <span className="num">{q.symbol}</span>
          <span>{q.name}</span>
        </button>
      ))}
    </div>
  );
}
