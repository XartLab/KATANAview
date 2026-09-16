/**
 * localStorage-backed `IExternalSaveLoadAdapter` for the Trading Terminal.
 *
 * Wiring this as `save_load_adapter` (widget option) + the `header_saveload`
 * featureset surfaces TV's **Save / Manage layouts** header buttons and makes
 * chart layouts, study/drawing/chart templates persist across reloads. Zero
 * backend — everything lives under a namespaced localStorage key. Swap this for
 * an HTTP adapter when a real charts server exists; the interface is identical.
 *
 * Methods/signatures match the TradingView Charting Library v31
 * `IExternalSaveLoadAdapter` (charts + study templates + drawing templates +
 * chart templates). All async (Promise) as TT expects.
 */

interface ChartMetaInfo {
  id: string;
  name: string;
  symbol: string;
  resolution: string;
  timestamp: number;
}
interface ChartData {
  id?: string;
  name: string;
  symbol: string;
  resolution: string;
  content: string;
}
interface StudyTemplateMetaInfo {
  name: string;
}
interface StudyTemplateData {
  name: string;
  content: string;
}

export interface SaveLoadAdapter {
  getAllCharts(): Promise<ChartMetaInfo[]>;
  removeChart(id: string | number): Promise<void>;
  saveChart(chartData: ChartData): Promise<string>;
  getChartContent(chartId: string | number): Promise<string>;
  getAllStudyTemplates(): Promise<StudyTemplateMetaInfo[]>;
  removeStudyTemplate(info: StudyTemplateMetaInfo): Promise<void>;
  saveStudyTemplate(data: StudyTemplateData): Promise<void>;
  getStudyTemplateContent(info: StudyTemplateMetaInfo): Promise<string>;
  getDrawingTemplates(toolName: string): Promise<string[]>;
  loadDrawingTemplate(toolName: string, templateName: string): Promise<string>;
  removeDrawingTemplate(toolName: string, templateName: string): Promise<void>;
  saveDrawingTemplate(toolName: string, templateName: string, content: string): Promise<void>;
  getAllChartTemplates(): Promise<string[]>;
  saveChartTemplate(name: string, content: object): Promise<void>;
  removeChartTemplate(name: string): Promise<void>;
  getChartTemplateContent(name: string): Promise<{ content?: object }>;
}

export interface SaveLoadAdapterOptions {
  workspaceId?: string;
  onError?: (error: unknown) => void;
}

const SCHEMA_VERSION = 1;
const DEFAULT_WORKSPACE = "default";
const memoryStores = new Map<string, Map<string, string>>();

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type ChartRecord = ChartMetaInfo & { content: string };
type StoredPayload<T> = { schemaVersion: number; data: T };

function storageFor(namespace: string): Store {
  if (typeof localStorage !== "undefined") return localStorage;
  let map = memoryStores.get(namespace);
  if (!map) {
    map = new Map<string, string>();
    memoryStores.set(namespace, map);
  }
  return {
    getItem: (key) => map?.get(key) ?? null,
    setItem: (key, value) => void map?.set(key, value),
    removeItem: (key) => void map?.delete(key),
  };
}

function workspacePrefix(namespace: string, workspaceId: string): string {
  return `${namespace}.tv.${workspaceId}.`;
}

/** Remove every persisted TV layout belonging to one workspace only. */
export function removeWorkspaceLayouts(namespace: string, workspaceId: string): void {
  const prefix = workspacePrefix(namespace, workspaceId);
  const store = storageFor(namespace);
  const keys: string[] = [];
  if (typeof localStorage !== "undefined") {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } else {
    const map = memoryStores.get(namespace);
    if (map) for (const key of map.keys()) if (key.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
}

/**
 * Build a localStorage `IExternalSaveLoadAdapter`. Pass a `namespace` to isolate
 * storage (e.g. per app/user), and a workspace id to isolate layouts within it.
 * Safe on SSR / no-localStorage (falls back to an in-memory map).
 */
export function createLocalStorageSaveLoadAdapter(
  namespace = "katana",
  options: SaveLoadAdapterOptions = {},
): SaveLoadAdapter {
  const workspaceId = options.workspaceId ?? DEFAULT_WORKSPACE;
  const prefix = workspacePrefix(namespace, workspaceId);
  const store = storageFor(namespace);
  const report = (error: unknown): void => options.onError?.(error);

  const read = <T>(key: string, fallback: T): T => {
    let raw: string | null;
    try {
      raw = store.getItem(prefix + key);
    } catch (error) {
      report(error);
      return fallback;
    }
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw) as StoredPayload<T> | T;
      if (typeof parsed === "object" && parsed !== null && "schemaVersion" in parsed) {
        if (parsed.schemaVersion !== SCHEMA_VERSION) {
          const error = new Error(
            `Unsupported TV layout schema version: ${String(parsed.schemaVersion)}`,
          );
          report(error);
          return fallback;
        }
        return parsed.data;
      }
      const migrated: StoredPayload<T> = { schemaVersion: SCHEMA_VERSION, data: parsed as T };
      try {
        store.setItem(prefix + key, JSON.stringify(migrated));
      } catch (error) {
        report(error);
      }
      return parsed as T;
    } catch (error) {
      report(error);
      return fallback;
    }
  };

  const write = (key: string, value: unknown): void => {
    try {
      store.setItem(prefix + key, JSON.stringify({ schemaVersion: SCHEMA_VERSION, data: value }));
    } catch (error) {
      report(error);
      throw error;
    }
  };

  return {
    // --- chart layouts ---
    async getAllCharts() {
      const charts = read<ChartRecord[]>("charts", []);
      return charts.map(({ id, name, symbol, resolution, timestamp }) => ({
        id,
        name,
        symbol,
        resolution,
        timestamp,
      }));
    },
    async saveChart(chartData) {
      const charts = read<ChartRecord[]>("charts", []);
      const id = chartData.id ?? String(Date.now());
      const record: ChartRecord = {
        id,
        name: chartData.name,
        symbol: chartData.symbol,
        resolution: chartData.resolution,
        timestamp: Math.floor(Date.now() / 1000),
        content: chartData.content,
      };
      const idx = charts.findIndex((chart) => chart.id === id);
      if (idx >= 0) charts[idx] = record;
      else charts.push(record);
      write("charts", charts);
      return id;
    },
    async getChartContent(chartId) {
      const charts = read<ChartRecord[]>("charts", []);
      return charts.find((chart) => chart.id === String(chartId))?.content ?? "";
    },
    async removeChart(id) {
      const charts = read<ChartRecord[]>("charts", []).filter((chart) => chart.id !== String(id));
      write("charts", charts);
    },

    // --- study templates ---
    async getAllStudyTemplates() {
      const map = read<Record<string, string>>("studyTemplates", {});
      return Object.keys(map).map((name) => ({ name }));
    },
    async saveStudyTemplate(data) {
      const map = read<Record<string, string>>("studyTemplates", {});
      map[data.name] = data.content;
      write("studyTemplates", map);
    },
    async getStudyTemplateContent(info) {
      const map = read<Record<string, string>>("studyTemplates", {});
      return map[info.name] ?? "";
    },
    async removeStudyTemplate(info) {
      const map = read<Record<string, string>>("studyTemplates", {});
      delete map[info.name];
      write("studyTemplates", map);
    },

    // --- drawing (line tool) templates, keyed by tool ---
    async getDrawingTemplates(toolName) {
      const map = read<Record<string, Record<string, string>>>("drawingTemplates", {});
      return Object.keys(map[toolName] ?? {});
    },
    async loadDrawingTemplate(toolName, templateName) {
      const map = read<Record<string, Record<string, string>>>("drawingTemplates", {});
      return map[toolName]?.[templateName] ?? "";
    },
    async saveDrawingTemplate(toolName, templateName, content) {
      const map = read<Record<string, Record<string, string>>>("drawingTemplates", {});
      (map[toolName] ??= {})[templateName] = content;
      write("drawingTemplates", map);
    },
    async removeDrawingTemplate(toolName, templateName) {
      const map = read<Record<string, Record<string, string>>>("drawingTemplates", {});
      if (map[toolName]) delete map[toolName][templateName];
      write("drawingTemplates", map);
    },

    // --- chart templates ---
    async getAllChartTemplates() {
      const map = read<Record<string, object>>("chartTemplates", {});
      return Object.keys(map);
    },
    async saveChartTemplate(name, content) {
      const map = read<Record<string, object>>("chartTemplates", {});
      map[name] = content;
      write("chartTemplates", map);
    },
    async getChartTemplateContent(name) {
      const map = read<Record<string, object>>("chartTemplates", {});
      return { content: map[name] };
    },
    async removeChartTemplate(name) {
      const map = read<Record<string, object>>("chartTemplates", {});
      delete map[name];
      write("chartTemplates", map);
    },
  };
}
