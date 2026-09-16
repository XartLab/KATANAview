// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_QUOTES } from "@/lib/market-data";
import { createExecutionGateway } from "@/lib/execution-gateway";
import { enterReplay, exitReplay } from "@/lib/kd-feed";
import { TRADING_TERMINAL_FEATURES } from "@katana/terminal";
import { TvTerminalPanel } from "./tv-terminal";
import type * as KatanaTerminal from "@katana/terminal";

const mocks = vi.hoisted(() => {
  const feed = { onReady: vi.fn() };
  const port = {};
  return {
    feed,
    port,
    createTvDatafeedAdapter: vi.fn(() => feed),
    getMarketDataReadPort: vi.fn(() => port),
    createGatewayBrokerFactory: vi.fn(() => vi.fn()),
    createLocalStorageSaveLoadAdapter: vi.fn(() => ({})),
    TradingTerminal: vi.fn(() => null),
  };
});

vi.mock("@katana/terminal", async (importOriginal) => ({
  // 真实包原样透传（含 canonical TRADING_TERMINAL_FEATURES），只替换需要观测/隔离的三个入口
  ...(await importOriginal<typeof KatanaTerminal>()),
  TradingTerminal: mocks.TradingTerminal,
  createGatewayBrokerFactory: mocks.createGatewayBrokerFactory,
  createLocalStorageSaveLoadAdapter: mocks.createLocalStorageSaveLoadAdapter,
}));
vi.mock("@/lib/market-data-read-port", () => ({
  getMarketDataReadPort: mocks.getMarketDataReadPort,
}));
vi.mock("@/lib/tv-datafeed-adapter", () => ({
  createTvDatafeedAdapter: mocks.createTvDatafeedAdapter,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  mocks.TradingTerminal.mockClear();
  mocks.createTvDatafeedAdapter.mockClear();
  mocks.feed.onReady.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function props(): Record<string, unknown> {
  return (
    (mocks.TradingTerminal.mock.calls as unknown as Array<[Record<string, unknown>]>).at(-1)?.[0] ??
    {}
  );
}

describe("TvTerminalPanel wiring", () => {
  it("shows a visible vendor dependency error instead of a blank host", async () => {
    await act(async () =>
      root.render(
        <TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />,
      ),
    );
    await act(async () =>
      (props().onError as (error: Error) => void)(new Error("sync-tv-vendor failed")),
    );

    expect(container.textContent).toContain("依赖未就绪");
    expect(container.textContent).toContain("sync-tv-vendor");
  });

  it("shows a visible reason while the datafeed is not ready", async () => {
    await act(async () =>
      root.render(
        <TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />,
      ),
    );

    expect(container.textContent).toContain("行情数据依赖未就绪");
    expect(container.textContent).toContain("datafeed");
  });

  it("renders no persistent safety/depth banners over the chart", async () => {
    // 无账户 gateway broker 必拒单，图上不再开任何交易 UI，因此也不需要一条常驻横幅去解释
    // "为什么点了没反应"；深度能力只在真正消费深度的面板里表达。
    const aShare =
      ALL_QUOTES.find((item) => /\d{6}\.(SS|SZ|BJ)$/.test(item.symbol)) ?? ALL_QUOTES[0];
    const gateway = createExecutionGateway();
    await act(async () =>
      root.render(<TvTerminalPanel quote={aShare} executionGateway={gateway} />),
    );
    await act(async () => (props().onReady as () => void)?.());

    for (const text of ["已锁定", "PAPER 已解锁", "不可下单", "深度未接入", "快照", "Broker"]) {
      expect(container.textContent).not.toContain(text);
    }
    await act(async () => gateway.unlock());
    expect(container.textContent).not.toContain("PAPER 已解锁");
  });

  it("shows feed provenance in the header only when it deviates from the static FIXTURE badge", async () => {
    // 容器头 lane 徽章已是 FIXTURE；默认 FIXTURE PLAYBACK 不再重复一份"来源：SYNTHETIC FIXTURE"，
    // 但进入 REPLAY 时 D-001 要求头上说出来。
    await act(async () =>
      root.render(
        <TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />,
      ),
    );
    expect(container.textContent).not.toContain("SYNTHETIC FIXTURE");
    expect(container.textContent).not.toContain("Trading Terminal");

    await act(async () => enterReplay());
    expect(container.textContent).toContain("REPLAY · SYNTHETIC FIXTURE");

    await act(async () => exitReplay());
    expect(container.textContent).not.toContain("REPLAY");
  });

  it("disables every TV trading surface for the account-less gateway broker", async () => {
    await act(async () =>
      root.render(
        <TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />,
      ),
    );
    expect(props().disabledFeatures).toEqual(
      expect.arrayContaining([...TRADING_TERMINAL_FEATURES, "right_toolbar", "show_object_tree"]),
    );
  });

  it("passes the port-backed feed, gateway broker, and save/load adapter without mock datafeed", async () => {
    await act(async () =>
      root.render(
        <TvTerminalPanel quote={ALL_QUOTES[0]} executionGateway={createExecutionGateway()} />,
      ),
    );
    expect(props().datafeed).toBe(mocks.feed);
    expect(mocks.createTvDatafeedAdapter).toHaveBeenCalledWith(mocks.getMarketDataReadPort());
    expect(props().brokerFactory).toBeDefined();
    expect(props().saveLoadAdapter).toBeDefined();
    expect(String(props().datafeed)).not.toContain("createMockDatafeed");
  });

  it("scopes layouts to the workspace and surfaces adapter persist errors visibly", async () => {
    await act(async () =>
      root.render(
        <TvTerminalPanel
          quote={ALL_QUOTES[0]}
          executionGateway={createExecutionGateway()}
          workspaceId="ws-42"
        />,
      ),
    );
    const call = mocks.createLocalStorageSaveLoadAdapter.mock.calls.at(-1) as unknown as [
      string,
      { workspaceId?: string; onError?: (e: unknown) => void },
    ];
    expect(call[0]).toBe("katana");
    expect(call[1].workspaceId).toBe("ws-42");
    await act(async () => call[1].onError?.(new Error("QuotaExceededError")));
    expect(container.textContent).toContain("布局保存失败");
    expect(container.textContent).toContain("QuotaExceededError");
  });
});
