# 币安的真实样本（测试夹具）

2026-10-17 从币安真实的公开接口抓下来的原样 JSON 与 WebSocket 消息（个别长数组截短，各文件的 `_source` 写明）：

- `spot-rest.json`：现货 exchangeInfo（BTCUSDT）、klines、aggTrades、depth、ticker/24hr、错误码 -1121
- `futures-rest.json`：U 本位 exchangeInfo（BTCUSDT）、klines、aggTrades（多一个 `nq`）、depth（带 E / T）、premiumIndex、openInterest、fundingRate、ticker/24hr
- `ws-messages.json`：现货组合流的 kline、aggTrade、depth 差量，各两条；U 本位的 depth 差量（带 `pu`）
- `futures-ws-routes.json`：U 本位 WebSocket 按路径分流的发现：kline / aggTrade / markPrice 走 `/market`，depth / bookTicker 走 `/public`

测试里在这些样本之上做的改动（造缺口、改序号、改成数组形状）都在测试代码里写明，样本文件本身不改。

#369 新增：

- `spot-book-ticker.json`：2026-10-26 在 `data-stream.binance.vision` 上**实录**的现货 bookTicker + aggTrade 50 帧，按到达顺序，未改动。现货 bookTicker 没有时间字段。
- `futures-force-order.json`：永续 forceOrder、`!forceOrder@arr`、全市场 `!bookTicker` 的样本，**不是实录**：字段读自币安文档（2026-10-25），示例数值照文档示例，
  数组形状、未知字段、缺字段的几条是为测解析容错而构造的（文件里写明）。云端连不上 fapi.binance.com（HTTP 451），没能在真接口上抓。
  永续 bookTicker 的**实录**样本在 `futures-ws-routes.json`（2026-10-17）。
