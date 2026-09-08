import { describe, expect, it, vi } from "vitest";
import { DataManagementHttpClient, DataManagementHttpError } from "./data-management-client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("DataManagementHttpClient", () => {
  it("exposes one typed read/action surface over the fixed route adapter", async () => {
    const fetcher = vi.fn<(input: URL | RequestInfo, init?: RequestInit) => Promise<Response>>(
      async (input, init) => {
        const url = new URL(String(input), "http://localhost");
        if (init?.method === "POST") return jsonResponse({ ok: true, job_id: "job_1" });
        if (url.searchParams.get("view") === "endpoints") {
          return jsonResponse({
            healthPath: "/health",
            testRounds: 4,
            endpoints: [{ url: "https://sg.example" }],
          });
        }
        if (url.searchParams.get("view") === "job")
          return jsonResponse({ id: url.searchParams.get("id"), status: "running" });
        if (url.searchParams.get("view") === "schema")
          return jsonResponse([{ name: "close", type: "float", desc: "收盘价" }]);
        if (url.searchParams.get("view") === "capability-matrix") {
          return jsonResponse({ tickflow_tier: "plugin", capabilities: [] });
        }
        return jsonResponse({ warnings: [], fetchedAt: "2026-08-24T00:00:00.000Z" });
      },
    );
    const client = new DataManagementHttpClient({ fetcher });

    await expect(client.getOverview()).resolves.toMatchObject({ warnings: [] });
    await expect(client.getCapabilityMatrix()).resolves.toEqual({
      tickflow_tier: "plugin",
      capabilities: [],
    });
    await expect(client.listEndpoints()).resolves.toMatchObject({ testRounds: 4 });
    await expect(client.getPipelineJob("job 1")).resolves.toEqual({
      id: "job 1",
      status: "running",
    });
    await expect(client.getSchema("enriched")).resolves.toEqual([
      { name: "close", type: "float", desc: "收盘价" },
    ]);
    await expect(client.execute({ type: "sync" })).resolves.toEqual({ ok: true, job_id: "job_1" });
    await expect(client.execute({ type: "cancelPipelineJob", id: "job 1" })).resolves.toEqual({
      ok: true,
      job_id: "job_1",
    });

    expect(
      fetcher.mock.calls.map(([input]: [URL | RequestInfo, RequestInit?]) => String(input)),
    ).toEqual([
      "/api/data-management",
      "/api/data-management?view=capability-matrix",
      "/api/data-management?view=endpoints",
      "/api/data-management?view=job&id=job%201",
      "/api/data-management?view=schema&table=enriched",
      "/api/data-management",
      "/api/data-management",
    ]);
    expect(fetcher.mock.calls[5]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ type: "sync" }),
    });
    expect(fetcher.mock.calls[6]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ type: "cancelPipelineJob", id: "job 1" }),
    });
  });
  it("surfaces the route adapter status and redacted error", async () => {
    const client = new DataManagementHttpClient({
      fetcher: vi.fn().mockResolvedValue(jsonResponse({ error: "端点未登记" }, 400)),
    });

    await expect(client.listEndpoints()).rejects.toEqual(
      new DataManagementHttpError(400, "端点未登记"),
    );
  });
});
