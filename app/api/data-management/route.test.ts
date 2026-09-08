import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const testEnv =
  (
    globalThis as typeof globalThis & {
      process?: { env: Record<string, string | undefined> };
    }
  ).process?.env ?? {};

const upstreamPaths = [
  "/api/data/status",
  "/api/regime/coverage",
  "/api/intraday/status",
  "/api/pipeline/jobs",
  "/api/settings/preferences",
  "/api/capabilities",
  "/api/ext-data",
  "/api/data/version",
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
type FetchMock = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;
let fetchMock = vi.fn<FetchMock>();

describe("/api/data-management", () => {
  beforeEach(() => {
    delete testEnv.KATANA_DATA_API_URL;
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE;
    fetchMock = vi.fn<FetchMock>();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete testEnv.KATANA_DATA_API_URL;
    delete testEnv.KATANA_DATA_API_ALLOW_REMOTE;
    delete testEnv.KATANA_DATA_API_BEARER_TOKEN;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("aggregates the registered overview paths and strips sensitive preferences", async () => {
    const payloads: Record<string, unknown> = {
      "/api/data/status": {
        daily: {
          rows: 120,
          earliest_date: "2024-01-02",
          latest_date: "2024-08-23",
          symbols_covered: 3,
          trading_days: 160,
        },
        storage: { total_size_mb: 12.5 },
        database_password: "status-secret",
      },
      "/api/regime/coverage": { rows: 80, earliest_date: "2024-01-02", latest_date: "2024-08-23" },
      "/api/intraday/status": { enabled: true, running: false, interval_s: 3 },
      "/api/pipeline/jobs": { active_id: null, jobs: [], error: "job-secret" },
      "/api/settings/preferences": {
        realtime_quotes_enabled: true,
        daily_data_provider: "tickflow",
        feishu_webhook_secret: "must-not-leak",
      },
      "/api/capabilities": {
        label: "TickFlow",
        capabilities: { "kline.daily.batch": { rpm: 30, batch: 100, subscribe: null } },
        privateKey: "capability-secret",
      },
      "/api/ext-data": {
        items: [
          { id: "concept", label: "概念", description: "概念数据", token: "extension-secret" },
        ],
      },
      "/api/data/version": { version: "v1.2.3" },
    };
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const path = new URL(String(input)).pathname;
      return jsonResponse(payloads[path]);
    });

    const response = await GET(new Request("http://localhost/api/data-management"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(upstreamPaths.length);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).origin).toBe("http://127.0.0.1:3018");
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual(
      expect.arrayContaining(upstreamPaths),
    );
    expect(
      new URL(
        String(
          fetchMock.mock.calls.find(
            ([input]) => new URL(String(input)).pathname === "/api/pipeline/jobs",
          )?.[0],
        ),
      ).search,
    ).toBe("?limit=20");
    expect(body).toMatchObject({
      dataStatus: {
        daily: {
          rows: 120,
          earliest_date: "2024-01-02",
          latest_date: "2024-08-23",
          symbols_covered: 3,
          trading_days: 160,
        },
        storage: { total_size_mb: 12.5 },
      },
      regimeCoverage: { rows: 80, earliest_date: "2024-01-02", latest_date: "2024-08-23" },
      intradayStatus: { enabled: true, running: false, interval_s: 3 },
      jobs: { active_id: null, jobs: [] },
      preferences: { realtime_quotes_enabled: true, daily_data_provider: "tickflow" },
      capabilities: {
        label: "TickFlow",
        capabilities: { "kline.daily.batch": { rpm: 30, batch: 100, subscribe: null } },
      },
      extensions: { items: [{ id: "concept", label: "概念", description: "概念数据" }] },
      version: "v1.2.3",
      warnings: [],
    });
    for (const secret of [
      "must-not-leak",
      "status-secret",
      "job-secret",
      "capability-secret",
      "extension-secret",
    ]) {
      expect(JSON.stringify(body)).not.toContain(secret);
    }
  });

  it("reports a failed aggregate without exposing its upstream response body", async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/data/status") {
        return new Response("database_password=upstream-secret", { status: 500 });
      }
      if (path === "/api/capabilities")
        return jsonResponse({ label: "TickFlow", capabilities: {} });
      if (path === "/api/data/version") return jsonResponse({ version: "v1.0.0" });
      return jsonResponse({});
    });

    const response = await GET(new Request("http://localhost/api/data-management"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.dataStatus).toBeNull();
    expect(body.warnings).toEqual([
      "/api/data/status 返回 HTTP 500",
      "/api/pipeline/jobs?limit=20 不可用",
      "/api/ext-data 不可用",
    ]);
    expect(JSON.stringify(body)).not.toContain("upstream-secret");
  });

  it("returns 503 when every overview request fails", async () => {
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED bearer=upstream-secret"));

    const response = await GET(new Request("http://localhost/api/data-management"));
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toEqual({ error: "数据服务不可用" });
    expect(JSON.stringify(body)).not.toContain("upstream-secret");
  });

  it("returns only sanitized registered endpoints", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        version: 2,
        description: "TickFlow endpoints",
        healthPath: "/health",
        testRounds: 4,
        source: "remote",
        token: "registry-secret",
        endpoints: [
          {
            id: "sg",
            url: "https://sg-api.tickflow.org/",
            label: "Singapore",
            region: "ap-southeast-1",
            description: "APAC endpoint",
            premium: false,
            apiKey: "endpoint-secret",
          },
          { id: "credentials", url: "https://user:password@example.com" },
          { id: "query", url: "https://example.com?token=secret" },
        ],
      }),
    );

    const response = await GET(new Request("http://localhost/api/data-management?view=endpoints"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      version: 2,
      description: "TickFlow endpoints",
      healthPath: "/health",
      testRounds: 4,
      source: "remote",
      endpoints: [
        {
          id: "sg",
          url: "https://sg-api.tickflow.org",
          label: "Singapore",
          region: "ap-southeast-1",
          description: "APAC endpoint",
          premium: false,
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("secret");
  });
  it("returns the sanitized capability routing matrix as an independent view", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        tickflow_tier: "plugin",
        capabilities: [
          {
            id: "daily",
            label: "日线",
            desc: "日线行情",
            field: "daily_data_provider",
            default: "tushare",
            tf_tier: "full",
            tf_available: true,
            usable: true,
            current: "tushare",
            current_display: "Tushare",
            effective: "custom",
            effective_display: "Custom",
            candidates: [
              {
                name: "custom",
                display: "Custom",
                kind: "custom",
                available: true,
                status: "ready",
                note: null,
              },
            ],
            pending: [],
          },
        ],
        secret: "matrix-secret",
      }),
    );

    const response = await GET(
      new Request("http://localhost/api/data-management?view=capability-matrix"),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      tickflow_tier: "plugin",
      capabilities: [{ id: "daily", field: "daily_data_provider", effective: "custom" }],
    });
    expect(JSON.stringify(body)).not.toContain("matrix-secret");
  });

  it("adapts reusable job, schema, and quote-interval reads to fixed upstream paths", async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/pipeline/jobs/job_1")
        return jsonResponse({ id: "job_1", status: "running", log: "secret" });
      if (url.pathname === "/api/data/schema/enriched")
        return jsonResponse([{ name: "close", type: "float", desc: "收盘价" }]);
      if (url.pathname === "/api/settings/preferences/quote-interval") {
        return jsonResponse({ interval: 3, min_interval: 0.5, max_interval: 60 });
      }
      throw new Error(`unexpected URL ${url}`);
    });

    const job = await GET(new Request("http://localhost/api/data-management?view=job&id=job_1"));
    const schema = await GET(
      new Request("http://localhost/api/data-management?view=schema&table=enriched"),
    );
    const quoteInterval = await GET(
      new Request("http://localhost/api/data-management?view=quote-interval"),
    );
    const invalidLimit = await GET(
      new Request("http://localhost/api/data-management?view=jobs&limit=101"),
    );

    expect(await job.json()).toEqual({ id: "job_1", status: "running" });
    expect(await schema.json()).toEqual([{ name: "close", type: "float", desc: "收盘价" }]);
    expect(await quoteInterval.json()).toEqual({
      interval: 3,
      min_interval: 0.5,
      max_interval: 60,
    });
    expect(invalidLimit.status).toBe(400);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("rejects a cross-origin mutation before contacting the upstream service", async () => {
    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      }),
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects mutations without Origin and never trusts a matching public request host", async () => {
    const missingOrigin = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      }),
    );
    const publicHost = await POST(
      new Request("https://attacker.example/api/data-management", {
        method: "POST",
        headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      }),
    );
    expect(missingOrigin.status).toBe(403);
    expect(publicHost.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts equivalent loopback hostnames when Next normalizes the request URL", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, job_id: "job_1" }));
    const response = await POST(
      new Request("http://localhost:3021/api/data-management", {
        method: "POST",
        headers: { Origin: "http://127.0.0.1:3021", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, job_id: "job_1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("allows endpoint tests only for a sanitized registered URL", async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/settings/endpoints") {
        return jsonResponse({ endpoints: [{ id: "sg", url: "https://sg-api.tickflow.org/" }] });
      }
      if (path === "/api/settings/test_endpoint") {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          url: "https://sg-api.tickflow.org",
          rounds: 5,
        });
        return jsonResponse({ ok: true, median_ms: 23 });
      }
      throw new Error(`unexpected path: ${path}`);
    });

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "testEndpoint", url: "https://sg-api.tickflow.org/" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, median_ms: 23 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects an unregistered endpoint without invoking the endpoint test", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ endpoints: [{ id: "sg", url: "https://sg-api.tickflow.org" }] }),
    );

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "testEndpoint", url: "https://other.example" }),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "端点未登记" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("接受单个数据集路由更新并转发原始 provider id", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "setDataProviders",
          providers: { daily_data_provider: "custom" },
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(new URL(String(input)).pathname).toBe("/api/settings/preferences/data-providers");
    expect(init).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ daily_data_provider: "custom" }),
    });
  });
  it("supports cancelling running pipeline jobs", async () => {
    fetchMock.mockImplementation(async (input: URL | RequestInfo, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path !== "/api/pipeline/jobs/job_123/cancel") {
        throw new Error(`unexpected path: ${path}`);
      }
      expect(init?.method).toBe("POST");
      return jsonResponse({ ok: true, status: "cancel_requested" });
    });

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "cancelPipelineJob", id: "job_123" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, status: "cancel_requested" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("返回缺失扩展时 404", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ items: [{ id: "concept" }] }));

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "runExtension", id: "missing" }),
      }),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "扩展数据不存在" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires explicit HTTPS and a bearer credential for a remote upstream", async () => {
    testEnv.KATANA_DATA_API_URL = "https://data-service.example";
    testEnv.KATANA_DATA_API_ALLOW_REMOTE = "true";

    const missingCredential = await GET(
      new Request("http://localhost/api/data-management?view=endpoints"),
    );
    expect(missingCredential.status).toBe(503);
    expect(await missingCredential.json()).toEqual({ error: "数据服务配置无效" });
    expect(fetchMock).not.toHaveBeenCalled();

    testEnv.KATANA_DATA_API_URL = "http://data-service.example";
    testEnv.KATANA_DATA_API_BEARER_TOKEN = "remote-test-credential";
    const insecure = await GET(new Request("http://localhost/api/data-management?view=endpoints"));
    expect(insecure.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();

    testEnv.KATANA_DATA_API_URL = "https://data-service.example";
    fetchMock.mockResolvedValue(jsonResponse({ endpoints: [{ url: "https://api.tickflow.org" }] }));
    const authorized = await GET(
      new Request("http://localhost/api/data-management?view=endpoints"),
    );

    expect(authorized.status).toBe(200);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://data-service.example/api/settings/endpoints",
    );
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers).toMatchObject({
      Authorization: "Bearer remote-test-credential",
    });
  });

  it("does not expose an upstream mutation error body", async () => {
    fetchMock.mockResolvedValue(
      new Response('{"detail":"filesystem D:/secret-data"}', { status: 500 }),
    );

    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body).toEqual({ error: "数据服务请求失败" });
    expect(JSON.stringify(body)).not.toContain("secret-data");
  });

  it("requires the exact clear confirmation before contacting upstream", async () => {
    const response = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "clearData", confirmation: "CLEAR LOCAL MARKET DATA " }),
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "清除确认短语不匹配" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("imports the route and enforces clear concurrency plus cooldown", async () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    let resolveFirst!: (response: Response) => void;
    fetchMock
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(jsonResponse({ ok: true }));
    const makeRequest = () =>
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "clearData", confirmation: "CLEAR LOCAL MARKET DATA" }),
      });

    const running = POST(makeRequest());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const concurrent = await POST(makeRequest());
    resolveFirst(jsonResponse({ ok: true }));
    const accepted = await running;
    const coolingDown = await POST(makeRequest());
    await vi.advanceTimersByTimeAsync(60_001);
    const afterCooldown = await POST(makeRequest());

    expect(accepted.status).toBe(200);
    expect(concurrent.status).toBe(429);
    expect(coolingDown.status).toBe(429);
    expect(afterCooldown.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [input, init] = fetchMock.mock.calls[0]!;
    expect(new URL(String(input)).pathname).toBe("/api/data/clear");
    expect(init).toMatchObject({ method: "POST" });
    expect((init as RequestInit).body).toBeUndefined();
  });
  it("rejects oversized request and upstream response bodies without exposing their contents", async () => {
    const oversizedRequest = await POST(
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync", padding: "x".repeat(20_000) }),
      }),
    );
    expect(oversizedRequest.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(
      jsonResponse({ endpoints: [{ url: `https://${"x".repeat(300_000)}.example` }] }),
    );
    const oversizedResponse = await GET(
      new Request("http://localhost/api/data-management?view=endpoints"),
    );
    expect(oversizedResponse.status).toBe(502);
    expect(await oversizedResponse.json()).toEqual({ error: "数据服务请求失败" });
  });

  it("bounds concurrent mutations and releases capacity after completion", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const makeRequest = () =>
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      });

    const running = Array.from({ length: 4 }, () => POST(makeRequest()));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    const rejected = await POST(makeRequest());
    expect(rejected.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    for (const resolve of resolvers) resolve(jsonResponse({ ok: true }));
    const completed = await Promise.all(running);
    expect(completed.every((response) => response.status === 200)).toBe(true);
  });

  it("rate limits sustained mutation bursts", async () => {
    vi.useFakeTimers({ now: Date.now() + 300_000 });
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const makeRequest = () =>
      new Request("http://localhost/api/data-management", {
        method: "POST",
        headers: { Origin: "http://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ type: "sync" }),
      });

    const allowed: Response[] = [];
    for (let index = 0; index < 30; index += 1) allowed.push(await POST(makeRequest()));
    const rejected = await POST(makeRequest());

    expect(allowed.every((response) => response.status === 200)).toBe(true);
    expect(rejected.status).toBe(429);
    expect(rejected.headers.get("retry-after")).toBe("60");
    expect(fetchMock).toHaveBeenCalledTimes(30);
  });
});
