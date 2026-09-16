"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  TradingTerminal,
  TRADING_TERMINAL_FEATURES,
  createGatewayBrokerFactory,
  createLocalStorageSaveLoadAdapter,
  injectReplayButton,
  DARK_OVERRIDES,
  type TvWidget,
} from "@katana/terminal";
import { createTvDatafeedAdapter } from "@/lib/tv-datafeed-adapter";
import { getMarketDataReadPort } from "@/lib/market-data-read-port";
import type { Quote } from "@/lib/market-data";
import { formatFeedSourceLabel, getFeedStatus, subscribeFeedStatus } from "@/lib/kd-feed";
import { PanelShell } from "../panel-shell";
import type { PanelSpec } from "@/lib/panel-spec";
import type { ExecutionGateway } from "@/lib/execution-gateway";

// 无账户 gateway broker（accountsMetainfo 恒 []、connectionStatus Disconnected）对每个 TV 侧
// mutation 都经 ExecutionGateway 拒绝。brokerFactory 仍注入以保住这条唯一执行 seam，但图上不开
// 任何交易 UI：开着的按钮点了必拒，再配一条常驻横幅去解释"为什么点了没反应"只是噪声。
// 右侧 toolbar（自选/详情/数据窗口/对象树）同样关：自选由工作区自己的面板承担，TV 内再开
// 一份在 6 列面板里把 K 线压到 ~42% 宽（evidence-2026-09-12 量化）。
// 账户接入或按 TV 目标页恢复右栏时，由 tv-chart-page-parity §3 / openalice-embedded 另行裁定。
const TV_PANEL_DISABLED_FEATURES = [
  ...TRADING_TERMINAL_FEATURES,
  "right_toolbar",
  "show_object_tree",
];

export function TvTerminalPanel({
  quote,
  executionGateway,
  workspaceId,
  onClose,
}: {
  quote: Quote;
  executionGateway: ExecutionGateway;
  workspaceId?: string;
  onClose?: () => void;
}) {
  const datafeed = useMemo(() => createTvDatafeedAdapter(getMarketDataReadPort()), []);
  // 容器头的 lane 徽章是静态 FIXTURE（TV_TERMINAL_SPEC.lane.mode）；feed 进入 REPLAY / LIVE-partial
  // 时必须在头上说出来（D-001），默认 FIXTURE PLAYBACK 时与徽章重复则不再显示第二份。
  // 与 source-status-bar 同一消费模式（getFeedStatus 每次返回新快照，不能作 useSyncExternalStore 的 getSnapshot）
  const [feedStatus, setFeedStatus] = useState(getFeedStatus);
  useEffect(() => subscribeFeedStatus(setFeedStatus), []);
  const brokerFactory = useMemo(
    () => createGatewayBrokerFactory(executionGateway),
    [executionGateway],
  );
  const [persistError, setPersistError] = useState<string | null>(null);
  // 布局持久化按工作区分命名空间；quota / 损坏 JSON 经 onError 变成面板可见状态，不静默
  const saveLoadAdapter = useMemo(
    () =>
      createLocalStorageSaveLoadAdapter("katana", {
        workspaceId,
        onError: (error) => setPersistError(error instanceof Error ? error.message : String(error)),
      }),
    [workspaceId],
  );
  const [datafeedReady, setDatafeedReady] = useState(false);
  const [vendorError, setVendorError] = useState<Error | null>(null);

  useEffect(() => {
    let active = true;
    try {
      datafeed.onReady(() => {
        if (active) setDatafeedReady(true);
      });
    } catch (error) {
      // 不在 effect 内同步 setState（react-hooks/set-state-in-effect）；错误态下一拍再落
      queueMicrotask(() => {
        if (active) setVendorError(error instanceof Error ? error : new Error(String(error)));
      });
    }
    return () => {
      active = false;
    };
  }, [datafeed]);

  const handleReady = useCallback((widget: TvWidget) => {
    try {
      injectReplayButton(widget);
    } catch {
      /* 私有注入面不可用时静默降级 */
    }
  }, []);
  const handleError = useCallback((error: Error) => {
    setVendorError(error);
  }, []);

  return (
    <PanelShell
      icon="monitoring"
      title={`TV 终端 · ${quote.symbol}`}
      status={
        feedStatus.mode === "FIXTURE PLAYBACK" ? undefined : formatFeedSourceLabel(feedStatus)
      }
      onClose={onClose}
      bodyClassName="chart-body"
    >
      {vendorError && (
        <div className="kd-data-warning no-drag" role="alert">
          依赖未就绪：TV vendor 缺失或加载失败（{vendorError.message}），请运行 sync-tv-vendor
        </div>
      )}
      {!vendorError && !datafeedReady && (
        <div className="kd-data-warning no-drag" role="status">
          行情数据依赖未就绪：datafeed 未就绪
        </div>
      )}
      {persistError && (
        <div className="kd-data-warning no-drag" role="alert">
          布局保存失败：{persistError}
        </div>
      )}
      <div className="no-drag" style={{ flex: 1, minHeight: 0 }}>
        <TradingTerminal
          symbol={quote.symbol}
          interval="5"
          datafeed={datafeed}
          brokerFactory={brokerFactory}
          disabledFeatures={TV_PANEL_DISABLED_FEATURES}
          saveLoadAdapter={saveLoadAdapter}
          theme="Dark"
          customCssUrl="/tradingview-neutral.css"
          locale="zh"
          timezone="Asia/Shanghai"
          autosize
          overrides={DARK_OVERRIDES}
          onReady={handleReady}
          onError={handleError}
        />
      </div>
    </PanelShell>
  );
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const TV_TERMINAL_SPEC: PanelSpec<"tvterminal"> = {
  type: "tvterminal",
  component: TvTerminalPanel,
  meta: {
    label: "TV终端",
    icon: "monitoring",
    w: 8,
    h: 14,
    minW: 6,
    minH: 10,
    lane: { tier: "HOT", transport: "kd-feed", mode: "FIXTURE" },
  },
  commands: ["TT"],
  quoteBound: true,
  multiInstance: true,
  settings: [],
};
