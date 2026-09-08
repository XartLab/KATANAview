import { describe, expect, it } from "vitest";
import type { Layout } from "react-grid-layout/legacy";
import { PANEL_META, PANEL_SPECS } from "@/components/terminal/panel-registry";
import {
  BLANK_TEMPLATE,
  WORKSPACE_TEMPLATE_FAMILIES,
  WORKSPACE_TEMPLATES,
  cloneWorkspaceTemplate,
  validateWorkspaceTemplateCatalog,
} from "./workspace-template-catalog";

const EXPECTED_NAMES = [
  "A股盯盘",
  "盘中综合",
  "全球指数",
  "ETF 资产监控",
  "外汇工作台",
  "商品工作台",
  "盘中资金动向",
  "题材资金",
  "连板天梯",
  "涨停晋级",
  "每日复盘",
  "集合竞价",
  "Crypto订单流",
  "期货订单流",
  "FNO 期权期货",
  "DOM Scalp",
  "Footprint Focus",
  "Liquidity Hunter",
  "研究桌",
  "题材雷达",
  "回测实验室",
  "多股对比",
];

const EXPECTED_FAMILIES = [
  "market-monitor",
  "capital-flow",
  "momentum",
  "review-auction",
  "orderflow",
  "research",
  "quant-risk",
  "multi-asset",
];
describe("workspace template catalog", () => {
  it("exposes eight non-empty families and all cross-asset owned presets", () => {
    expect(WORKSPACE_TEMPLATE_FAMILIES.map((family) => family.id)).toEqual(EXPECTED_FAMILIES);
    expect(WORKSPACE_TEMPLATES).toHaveLength(22);
    const etf = WORKSPACE_TEMPLATES.find((template) => template.id === "etf-monitor")!;
    expect(etf.universe).toBe("etf");
    expect(etf.panels.map((panel) => panel.type)).toEqual(
      expect.arrayContaining(["financials", "fundmetrics", "shareholding", "dividends"]),
    );
    const fno = WORKSPACE_TEMPLATES.find((template) => template.id === "fno-workbench")!;
    expect(fno.universe).toBe("us_futures");
    expect(fno.panels.map((panel) => panel.type)).toEqual(
      expect.arrayContaining([
        "options",
        "optanalytics",
        "orderbook",
        "footprint",
        "tape",
        "order",
      ]),
    );
    expect(WORKSPACE_TEMPLATES.map((template) => template.name)).toEqual(EXPECTED_NAMES);
    for (const family of WORKSPACE_TEMPLATE_FAMILIES) {
      expect(WORKSPACE_TEMPLATES.some((template) => template.family === family.id)).toBe(true);
    }
  });

  it("keeps every preset id unique and does not introduce a panel type", () => {
    const ids = WORKSPACE_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(PANEL_SPECS).toHaveLength(51);
    const knownTypes = new Set(PANEL_SPECS.map((spec) => spec.type));
    for (const template of WORKSPACE_TEMPLATES) {
      for (const panel of template.panels) expect(knownTypes.has(panel.type)).toBe(true);
    }
  });

  it("validates the complete catalog without an issue", () => {
    expect(validateWorkspaceTemplateCatalog()).toEqual([]);
  });

  it("sizes every layout item for the largest PanelSpec minimum in its container", () => {
    for (const template of WORKSPACE_TEMPLATES) {
      const panelsById = new Map(template.panels.map((panel) => [panel.id, panel]));
      for (const container of template.containers ?? []) {
        const item = template.layout.find(
          (candidate: Layout[number]) => candidate.i === container.id,
        );
        expect(item).toBeDefined();
        const meta = container.memberIds.map((id) => PANEL_META[panelsById.get(id)!.type]);
        expect(item!.w).toBeGreaterThanOrEqual(Math.max(...meta.map((entry) => entry.minW)));
        expect(item!.h).toBeGreaterThanOrEqual(Math.max(...meta.map((entry) => entry.minH)));
      }
    }
  });

  it("records provenance without copied code for every preset and the blank template", () => {
    for (const template of [...WORKSPACE_TEMPLATES, BLANK_TEMPLATE]) {
      expect(template.source.codeCopied).toBe(false);
      expect(template.source.label.trim()).not.toBe("");
    }
  });

  it("deep-clones panels, nested config, containers, layout and filters", () => {
    const source = {
      ...WORKSPACE_TEMPLATES.find((template) => template.id === "dom-scalp")!,
      filters: { symbols: ["BTC-USDT", "ETH-USDT"] },
    };
    const first = cloneWorkspaceTemplate(source);
    const second = cloneWorkspaceTemplate(source);
    const firstDom = first.panels.find((panel) => panel.type === "orderbook")!;
    const secondDom = second.panels.find((panel) => panel.type === "orderbook")!;
    const firstColumns = firstDom.config.columns as { visible: string[] };
    const secondColumns = secondDom.config.columns as { visible: string[] };
    const originalVisibleCount = secondColumns.visible.length;
    const firstFilterSymbols = first.filters!.symbols as string[];
    const secondFilterSymbols = second.filters!.symbols as string[];
    const originalFilterCount = secondFilterSymbols.length;

    firstColumns.visible.pop();
    first.containers![0].memberIds.push("mutation-sentinel");
    first.layout[0].w = 1;
    firstFilterSymbols.pop();

    expect(secondColumns.visible).toHaveLength(originalVisibleCount);
    expect(second.containers![0].memberIds).not.toContain("mutation-sentinel");
    expect(second.layout[0].w).not.toBe(1);
    expect(second.filters).toEqual(source.filters);
    expect(secondFilterSymbols).toHaveLength(originalFilterCount);
    expect(source).toEqual(second);
  });
});
