import { describe, expect, it, vi } from "vitest";
import { createExecutionGateway } from "../../../../lib/execution-gateway";
import type { IBrokerConnectionAdapterHost } from "./types";
import { createGatewayBrokerFactory, GatewayBrokerRejectedError, toGatewayIntent } from "./gateway";
import { OrderType, Side } from "./types";

function hostStub(): IBrokerConnectionAdapterHost {
  return {
    factory: {
      createDelegate: vi.fn(),
      createWatchedValue: <T>(value?: T) => ({
        value: () => value as T,
        setValue: vi.fn(),
      }),
    },
    connectionStatusUpdate: vi.fn(),
    orderUpdate: vi.fn(),
    orderPartialUpdate: vi.fn(),
    positionUpdate: vi.fn(),
    executionUpdate: vi.fn(),
    realtimeUpdate: vi.fn(),
    plUpdate: vi.fn(),
    equityUpdate: vi.fn(),
    domUpdate: vi.fn(),
  };
}

describe("TV321 gateway broker seam", () => {
  it("is account-less and read-only when constructed", async () => {
    const gateway = createExecutionGateway();
    const broker = createGatewayBrokerFactory(gateway)(hostStub());

    expect(broker.connectionStatus()).toBe(3);
    await expect(broker.isTradable("BTC-USDT-SWAP.OKX")).resolves.toEqual({
      tradable: false,
      reason: expect.stringContaining("read-only"),
    });
    await expect(broker.accountsMetainfo()).resolves.toEqual([]);
    await expect(broker.orders()).resolves.toEqual([]);
    await expect(broker.positions()).resolves.toEqual([]);
    expect(broker.currentAccount()).toBe("");
  });

  it("translates placeOrder to a tv_terminal intent and surfaces rejection", async () => {
    const gateway = createExecutionGateway();
    const broker = createGatewayBrokerFactory(gateway)(hostStub());
    const order = {
      symbol: "BTC-USDT-SWAP.OKX",
      type: OrderType.Limit,
      side: Side.Buy,
      qty: 2,
      limitPrice: 64000,
    };
    await expect(broker.placeOrder(order, "looks-confirmed")).rejects.toMatchObject({
      name: "GatewayBrokerRejectedError",
      verdict: { decision: "REJECTED" },
      intent: {
        kind: "limit",
        symbol: order.symbol,
        side: "buy",
        qty: 2,
        price: 64000,
      },
    });
    expect(gateway.getAuditRecords()).toMatchObject([
      { source: "tv_terminal", intent: { kind: "limit", symbol: order.symbol } },
    ]);
    expect(gateway.getAuditRecords()[0].intent).not.toHaveProperty("confirmToken");
  });

  it("routes modify, cancel and close through the same gateway, never host/exchange calls", async () => {
    const gateway = createExecutionGateway();
    const host = hostStub();
    const broker = createGatewayBrokerFactory(gateway, { defaultSymbol: "BTC-USDT-SWAP.OKX" })(
      host,
    );
    const working = {
      id: "order-1",
      symbol: "BTC-USDT-SWAP.OKX",
      type: OrderType.Limit,
      side: Side.Sell,
      qty: 1,
      status: 6 as const,
      limitPrice: 66000,
    };

    await expect(broker.modifyOrder(working)).rejects.toBeInstanceOf(GatewayBrokerRejectedError);
    await expect(broker.cancelOrder(working.id)).rejects.toBeInstanceOf(GatewayBrokerRejectedError);
    await expect(broker.closePosition!("position-1")).rejects.toBeInstanceOf(
      GatewayBrokerRejectedError,
    );

    expect(
      gateway.getAuditRecords().map(({ source, intent }) => ({ source, kind: intent.kind })),
    ).toEqual([
      { source: "tv_terminal", kind: "limit" },
      { source: "tv_terminal", kind: "cancelAll" },
      { source: "tv_terminal", kind: "flatten" },
    ]);
    expect(host.orderUpdate).not.toHaveBeenCalled();
    expect(host.executionUpdate).not.toHaveBeenCalled();
    expect(host.positionUpdate).not.toHaveBeenCalled();
  });

  it("keeps TV order mapping deterministic without accepting a confirm id as execution authority", () => {
    expect(
      toGatewayIntent(
        {
          symbol: "ETH-USDT-SWAP.OKX",
          type: OrderType.Market,
          side: Side.Sell,
          qty: 3,
          isClose: true,
        },
        "*",
      ),
    ).toEqual({
      kind: "flatten",
      symbol: "ETH-USDT-SWAP.OKX",
      side: "sell",
      qty: 3,
    });
  });
  it("routes every TV mutation through the gateway and never fabricates account data", async () => {
    const gateway = createExecutionGateway();
    const submit = vi.spyOn(gateway, "submit");
    const broker = createGatewayBrokerFactory(gateway, { defaultSymbol: "AAPL" })(hostStub());
    const order = {
      id: "order-1",
      symbol: "AAPL",
      type: OrderType.Limit,
      side: Side.Buy,
      qty: 1,
      status: 6 as const,
      limitPrice: 100,
    };
    const reversePosition = (
      broker as typeof broker & { reversePosition: (id: string) => Promise<void> }
    ).reversePosition;

    await expect(broker.placeOrder(order)).rejects.toBeInstanceOf(GatewayBrokerRejectedError);
    await expect(broker.modifyOrder(order)).rejects.toBeInstanceOf(GatewayBrokerRejectedError);
    await expect(broker.cancelOrder("order-1")).rejects.toBeInstanceOf(GatewayBrokerRejectedError);
    await expect(broker.closePosition?.("position-1")).rejects.toBeInstanceOf(
      GatewayBrokerRejectedError,
    );
    await expect(reversePosition("position-1")).rejects.toBeInstanceOf(GatewayBrokerRejectedError);

    const calls = submit.mock.calls as unknown as Array<[string, { kind: string }]>;
    expect(calls.map(([, intent]) => intent.kind)).toEqual([
      "limit",
      "limit",
      "cancelAll",
      "flatten",
      "reverse",
    ]);
    expect(calls.every(([source]) => source === "tv_terminal")).toBe(true);
    await expect(broker.executions("AAPL")).resolves.toEqual([]);
    await expect(broker.accountsMetainfo()).resolves.toEqual([]);
    await expect(broker.orders()).resolves.toEqual([]);
    await expect(broker.positions()).resolves.toEqual([]);
    await expect(broker.isTradable("AAPL")).resolves.toMatchObject({ tradable: false });
  });
});
