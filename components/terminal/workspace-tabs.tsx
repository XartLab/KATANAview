"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Workspace } from "./dashboard";
import {
  BLANK_TEMPLATE,
  WORKSPACE_TEMPLATE_FAMILIES,
  WORKSPACE_TEMPLATES,
  type WorkspaceTemplate,
  type WorkspaceTemplateFamilyId,
} from "@/lib/workspace-templates";
import type { SavedView } from "@/lib/saved-views";

const PICKER_WIDTH = 720;
const PICKER_MAX_HEIGHT = 560;
const PICKER_GUTTER = 8;
const PICKER_OFFSET = 4;

export function WorkspaceTabs({
  workspaces,
  activeId,
  onSwitch,
  onAdd,
  onClose,
  onRename,
  savedViews,
  onSaveView,
  onLoadView,
  onDeleteView,
}: {
  workspaces: Workspace[];
  activeId: string;
  onSwitch: (id: string) => void;
  onAdd: (template?: WorkspaceTemplate) => void;
  onClose: (id: string) => void;
  onRename: (id: string, name: string) => void;
  savedViews: SavedView[];
  onSaveView: (name: string, viewId?: string) => void;
  onLoadView: (view: SavedView) => void;
  onDeleteView: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveDraft, setSaveDraft] = useState("");
  const [query, setQuery] = useState("");
  const [activeFamilyId, setActiveFamilyId] = useState<WorkspaceTemplateFamilyId>(
    WORKSPACE_TEMPLATE_FAMILIES[0].id,
  );
  const [menuPosition, setMenuPosition] = useState({
    top: 0,
    left: 0,
    maxHeight: PICKER_MAX_HEIGHT,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const familyRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pickerId = useId();

  const activeFamily =
    WORKSPACE_TEMPLATE_FAMILIES.find((family) => family.id === activeFamilyId) ??
    WORKSPACE_TEMPLATE_FAMILIES[0];
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const visibleTemplates = useMemo(() => {
    if (!normalizedQuery) {
      return WORKSPACE_TEMPLATES.filter((template) => template.family === activeFamily.id);
    }

    return WORKSPACE_TEMPLATES.filter((template) => {
      const family = WORKSPACE_TEMPLATE_FAMILIES.find((item) => item.id === template.family);
      return [template.name, template.desc, family?.label, family?.description].some((value) =>
        value?.toLocaleLowerCase("zh-CN").includes(normalizedQuery),
      );
    });
  }, [activeFamily.id, normalizedQuery]);

  const updatePickerPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(PICKER_WIDTH, Math.max(0, window.innerWidth - PICKER_GUTTER * 2));
    const left = Math.max(
      PICKER_GUTTER,
      Math.min(rect.left, window.innerWidth - width - PICKER_GUTTER),
    );
    const availableBelow = window.innerHeight - rect.bottom - PICKER_OFFSET - PICKER_GUTTER;
    const availableAbove = rect.top - PICKER_OFFSET - PICKER_GUTTER;
    const openBelow =
      availableBelow >= Math.min(320, PICKER_MAX_HEIGHT) || availableBelow >= availableAbove;
    const availableHeight = Math.max(0, openBelow ? availableBelow : availableAbove);
    const maxHeight = Math.min(PICKER_MAX_HEIGHT, availableHeight);
    const top = openBelow
      ? rect.bottom + PICKER_OFFSET
      : Math.max(PICKER_GUTTER, rect.top - PICKER_OFFSET - maxHeight);
    setMenuPosition({ top, left, maxHeight });
  }, []);

  const closePicker = useCallback((restoreFocus: boolean) => {
    setMenuOpen(false);
    setQuery("");
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (editingId) inputRef.current?.select();
  }, [editingId]);

  useEffect(() => {
    if (!menuOpen) return;
    updatePickerPosition();
    const focusFrame = requestAnimationFrame(() => searchRef.current?.focus());

    function onDocClick(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || pickerRef.current?.contains(target)) return;
      closePicker(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      closePicker(true);
    }

    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePickerPosition);
    window.addEventListener("scroll", updatePickerPosition, true);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePickerPosition);
      window.removeEventListener("scroll", updatePickerPosition, true);
    };
  }, [closePicker, menuOpen, updatePickerPosition]);

  function pickTemplate(template: WorkspaceTemplate) {
    onAdd(template);
    closePicker(true);
  }

  function selectFamily(familyId: WorkspaceTemplateFamilyId) {
    setActiveFamilyId(familyId);
    setQuery("");
  }

  function onFamilyKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      nextIndex = (index + 1) % WORKSPACE_TEMPLATE_FAMILIES.length;
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      nextIndex =
        (index - 1 + WORKSPACE_TEMPLATE_FAMILIES.length) % WORKSPACE_TEMPLATE_FAMILIES.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = WORKSPACE_TEMPLATE_FAMILIES.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    const family = WORKSPACE_TEMPLATE_FAMILIES[nextIndex];
    selectFamily(family.id);
    familyRefs.current[nextIndex]?.focus();
  }

  function onTemplateActionKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const actions: HTMLButtonElement[] = Array.from(
      pickerRef.current?.querySelectorAll<HTMLButtonElement>("[data-template-action]") ?? [],
    );
    const currentIndex = actions.indexOf(e.currentTarget);
    if (currentIndex < 0) return;

    e.preventDefault();
    let nextIndex = currentIndex;
    if (e.key === "ArrowDown") nextIndex = (currentIndex + 1) % actions.length;
    else if (e.key === "ArrowUp") nextIndex = (currentIndex - 1 + actions.length) % actions.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = actions.length - 1;
    actions[nextIndex]?.focus();
  }

  function startRename(ws: Workspace) {
    setEditingId(ws.id);
    setDraft(ws.name);
  }

  function commitRename() {
    if (editingId) {
      const name = draft.trim();
      if (name) onRename(editingId, name);
    }
    setEditingId(null);
  }

  // roving tabindex（tasks.md:35）：同时只有 active tab `tabIndex=0`，其余 `-1`。
  // ← → Home/End 切换，关闭/移动后焦点稳定（不弹回 body）由 useEffect 监听实例变化接管。
  const tabRefs = useRef<Array<HTMLDivElement | null>>([]);
  const focusStabilityKey = useRef<string | null>(null);
  // 关闭 active tab 时，被卸载的那个节点带着焦点一起消失，document.activeElement
  // 会退回 body——此时拿 activeElement 与现存 tab 比对永远匹配不上。所以焦点是否
  // 「本来在本 tablist 内」必须自己记，不能事后推断。
  const focusWasInsideRef = useRef(false);
  const focusTab = useCallback((targetIndex: number) => {
    const node = tabRefs.current[targetIndex];
    if (node) node.focus();
  }, []);
  const activeIndex = workspaces.findIndex((ws) => ws.id === activeId);
  const instanceIds = workspaces.map((ws) => ws.id).join("|");
  useEffect(() => {
    if (focusStabilityKey.current === instanceIds) return;
    focusStabilityKey.current = instanceIds;
    if (activeIndex < 0) return;
    const node = tabRefs.current[activeIndex];
    if (!node) return;
    if (!focusWasInsideRef.current) return;
    const active = document.activeElement;
    // 焦点已被卸载带走（落回 body 或指向脱离文档的节点）时才接管；
    // 用户主动把焦点移到 tablist 之外，不强行拉回。
    const lostFocus = active === null || active === document.body || !document.contains(active);
    const stillOnATab = tabRefs.current.some((entry) => entry !== null && active === entry);
    if (lostFocus || stillOnATab) node.focus();
  }, [instanceIds, activeIndex]);

  function workspaceTabKeyDown(e: ReactKeyboardEvent<HTMLDivElement>, index: number) {
    if (e.currentTarget !== e.target) return;
    let target = index;
    if (e.key === "ArrowRight") target = (index + 1) % workspaces.length;
    else if (e.key === "ArrowLeft") target = (index - 1 + workspaces.length) % workspaces.length;
    else if (e.key === "Home") target = 0;
    else if (e.key === "End") target = workspaces.length - 1;
    else return;
    e.preventDefault();
    focusTab(target);
  }

  return (
    <div className="workspace-tabs" role="tablist" aria-label="工作区">
      {workspaces.map((ws, idx) => (
        <div
          key={ws.id}
          ref={(node) => {
            tabRefs.current[idx] = node;
          }}
          role="tab"
          aria-selected={ws.id === activeId}
          aria-controls={`workspace-panel-${ws.id}`}
          tabIndex={ws.id === activeId ? 0 : -1}
          className={`workspace-tab${ws.id === activeId ? " is-active" : ""}`}
          onClick={() => ws.id !== activeId && onSwitch(ws.id)}
          onKeyDown={(e) => workspaceTabKeyDown(e, idx)}
          onFocus={() => {
            focusWasInsideRef.current = true;
          }}
          onBlur={(e) => {
            // relatedTarget 为 null 通常是节点被卸载带走的焦点，此时不能判定为"用户离开"
            const next = e.relatedTarget;
            if (next === null) return;
            const movedToAnotherTab = tabRefs.current.some(
              (entry) => entry !== null && entry === next,
            );
            if (!movedToAnotherTab) focusWasInsideRef.current = false;
          }}
          onDoubleClick={() => startRename(ws)}
        >
          {editingId === ws.id ? (
            <input
              ref={inputRef}
              autoFocus
              className="workspace-tab-input no-drag"
              value={draft}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
                if (e.key === "Enter") commitRename();
                else if (e.key === "Escape") setEditingId(null);
              }}
              onClick={(e: ReactMouseEvent<HTMLInputElement>) => e.stopPropagation()}
            />
          ) : (
            <span className="workspace-tab-label">{ws.name}</span>
          )}
          {workspaces.length > 1 && (
            <button
              type="button"
              className="workspace-tab-close no-drag"
              aria-label={`关闭 ${ws.name}`}
              onClick={(e: ReactMouseEvent<HTMLButtonElement>) => {
                e.stopPropagation();
                onClose(ws.id);
              }}
            >
              <md-icon aria-hidden="true">close</md-icon>
            </button>
          )}
        </div>
      ))}
      <div className="saved-views-wrap no-drag">
        {saveOpen && (
          <form
            className="saved-view-form"
            onSubmit={(event) => {
              event.preventDefault();
              onSaveView(saveDraft);
              setSaveDraft("");
              setSaveOpen(false);
            }}
          >
            <label className="sr-only" htmlFor="saved-view-name">
              保存视图名称
            </label>
            <input
              id="saved-view-name"
              autoFocus
              value={saveDraft}
              placeholder="视图名称"
              onChange={(event) => setSaveDraft(event.target.value)}
            />
            <button type="submit" aria-label="确认保存视图">
              <md-icon aria-hidden="true">check</md-icon>
            </button>
            <button type="button" aria-label="取消保存视图" onClick={() => setSaveOpen(false)}>
              <md-icon aria-hidden="true">close</md-icon>
            </button>
          </form>
        )}
        <button
          type="button"
          className="workspace-view-button"
          aria-label="保存当前视图"
          title="保存当前视图"
          onClick={() => {
            setSaveDraft(workspaces.find((ws) => ws.id === activeId)?.name ?? "");
            setSaveOpen(true);
          }}
        >
          <md-icon aria-hidden="true">bookmark_add</md-icon>
        </button>
        <button
          type="button"
          className={`workspace-view-button${viewsOpen ? " is-active" : ""}`}
          aria-label="打开保存视图"
          aria-expanded={viewsOpen}
          onClick={() => setViewsOpen((open) => !open)}
        >
          <md-icon aria-hidden="true">bookmarks</md-icon>
          {savedViews.length > 0 && <span className="saved-views-count">{savedViews.length}</span>}
        </button>
        {viewsOpen && (
          <div className="saved-views-menu" role="menu" aria-label="保存视图列表">
            {savedViews.length === 0 ? (
              <span className="saved-views-empty">还没有保存的视图</span>
            ) : (
              savedViews.map((view) => (
                <div className="saved-view-row" key={view.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onLoadView(view);
                      setViewsOpen(false);
                    }}
                  >
                    <span>{view.name}</span>
                    <small>{new Date(view.updatedAt).toLocaleDateString("zh-CN")}</small>
                  </button>
                  <button
                    type="button"
                    aria-label={`删除 ${view.name}`}
                    onClick={() => onDeleteView(view.id)}
                  >
                    <md-icon aria-hidden="true">delete</md-icon>
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      <div className="ws-template-wrap">
        <button
          ref={triggerRef}
          type="button"
          className="workspace-tab-add"
          aria-label="新建工作区"
          title="新建工作区"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? pickerId : undefined}
          onClick={() => {
            if (menuOpen) {
              closePicker(false);
              return;
            }
            updatePickerPosition();
            setMenuOpen(true);
          }}
        >
          <md-icon aria-hidden="true">add</md-icon>
        </button>
      </div>
      {menuOpen &&
        createPortal(
          <div
            ref={pickerRef}
            id={pickerId}
            className="ws-template-menu no-drag"
            role="dialog"
            aria-modal="false"
            aria-labelledby={`${pickerId}-title`}
            style={menuPosition}
          >
            <header className="ws-template-header">
              <div className="ws-template-heading">
                <span id={`${pickerId}-title`} className="ws-template-title">
                  新建工作区
                </span>
                <span className="ws-template-kicker">选择预设布局，创建后仍可调整面板</span>
              </div>
              <button
                type="button"
                className="ws-template-close"
                aria-label="关闭模板选择器"
                onClick={() => closePicker(true)}
              >
                <md-icon aria-hidden="true">close</md-icon>
              </button>
            </header>

            <div className="ws-template-search">
              <md-icon aria-hidden="true">search</md-icon>
              <label className="sr-only" htmlFor={`${pickerId}-search`}>
                搜索工作区模板
              </label>
              <input
                ref={searchRef}
                id={`${pickerId}-search`}
                type="search"
                inputMode="search"
                placeholder={`搜索 ${WORKSPACE_TEMPLATES.length} 个预设…`}
                value={query}
                aria-controls={`${pickerId}-templates`}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
                onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
                  if (e.key !== "ArrowDown") return;
                  const firstAction =
                    pickerRef.current?.querySelector<HTMLButtonElement>("[data-template-action]");
                  if (!firstAction) return;
                  e.preventDefault();
                  firstAction.focus();
                }}
              />
              {query && (
                <button
                  type="button"
                  className="ws-template-search-clear"
                  aria-label="清除搜索"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  <md-icon aria-hidden="true">close</md-icon>
                </button>
              )}
            </div>

            <div className="ws-template-body">
              <nav className="ws-template-families" aria-label="模板族">
                <span className="ws-template-nav-label">模板族</span>
                <div role="tablist" aria-orientation="vertical">
                  {WORKSPACE_TEMPLATE_FAMILIES.map((family, index) => {
                    const selected = family.id === activeFamily.id;
                    return (
                      <button
                        key={family.id}
                        ref={(element: HTMLButtonElement | null) => {
                          familyRefs.current[index] = element;
                        }}
                        id={`${pickerId}-family-${family.id}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={`${pickerId}-panel`}
                        tabIndex={selected ? 0 : -1}
                        className={`ws-template-family${selected ? " is-active" : ""}`}
                        onClick={() => selectFamily(family.id)}
                        onKeyDown={(e: ReactKeyboardEvent<HTMLButtonElement>) =>
                          onFamilyKeyDown(e, index)
                        }
                      >
                        <span>{family.label}</span>
                        <span className="ws-template-family-count">
                          {
                            WORKSPACE_TEMPLATES.filter((template) => template.family === family.id)
                              .length
                          }
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              <section
                id={`${pickerId}-panel`}
                className="ws-template-content"
                role="tabpanel"
                aria-labelledby={`${pickerId}-family-${activeFamily.id}`}
              >
                <div className="ws-template-family-header">
                  <div>
                    <span className="ws-template-family-title">
                      {normalizedQuery ? "全部模板搜索" : activeFamily.label}
                    </span>
                    <p>
                      {normalizedQuery
                        ? `跨全部模板族搜索；当前模板族：${activeFamily.label}。${activeFamily.description}`
                        : activeFamily.description}
                    </p>
                  </div>
                  <span className="ws-template-count" aria-live="polite">
                    {visibleTemplates.length} 个预设
                  </span>
                </div>

                <ul id={`${pickerId}-templates`} className="ws-template-list">
                  {visibleTemplates.map((template) => {
                    const family = WORKSPACE_TEMPLATE_FAMILIES.find(
                      (item) => item.id === template.family,
                    );
                    return (
                      <li key={template.id}>
                        <button
                          type="button"
                          className="ws-template-row"
                          data-template-action
                          onClick={() => pickTemplate(template)}
                          onKeyDown={onTemplateActionKeyDown}
                        >
                          <md-icon aria-hidden="true">{template.icon}</md-icon>
                          <span className="ws-template-row-main">
                            <span className="ws-template-row-name">{template.name}</span>
                            <span className="ws-template-row-desc">{template.desc}</span>
                          </span>
                          {normalizedQuery && (
                            <span className="ws-template-row-family">{family?.label}</span>
                          )}
                          <md-icon className="ws-template-row-arrow" aria-hidden="true">
                            arrow_forward
                          </md-icon>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                {visibleTemplates.length === 0 && (
                  <div className="ws-template-empty" role="status">
                    <span>没有匹配的模板</span>
                    <span>更换关键词，或选择其他模板族浏览预设。</span>
                  </div>
                )}
              </section>
            </div>

            <footer className="ws-template-footer">
              <button
                type="button"
                className="ws-template-row ws-template-blank"
                data-template-action
                onClick={() => pickTemplate(BLANK_TEMPLATE)}
                onKeyDown={onTemplateActionKeyDown}
              >
                <md-icon aria-hidden="true">{BLANK_TEMPLATE.icon}</md-icon>
                <span className="ws-template-row-main">
                  <span className="ws-template-row-name">{BLANK_TEMPLATE.name}</span>
                  <span className="ws-template-row-desc">{BLANK_TEMPLATE.desc}</span>
                </span>
                <span className="ws-template-blank-action">从空白开始</span>
              </button>
            </footer>
          </div>,
          document.body,
        )}
    </div>
  );
}
