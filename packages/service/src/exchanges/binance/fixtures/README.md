# 币安的真实样本（测试夹具）

2026-10-17 从币安真实的公开接口抓下来的原样 JSON 与 WebSocket 消息（个别长数组截短，各文件的 `_source` 写明）：

- `spot-rest.json`：现货 exchangeInfo（BTCUSDT）、klines、aggTrades、depth、ticker/24hr、错误码 -1121
- `futures-rest.json`：U 本位 exchangeInfo（BTCUSDT）、klines、aggTrades（多一个 `nq`）、depth（带 E / T）、premiumIndex、openInterest、fundingRate、ticker/24hr
- `ws-messages.json`：现货组合流的 kline、aggTrade、depth 差量，各两条；U 本位的 depth 差量（带 `pu`）
- `futures-ws-routes.json`：U 本位 WebSocket 按路径分流的发现：kline / aggTrade / markPrice 走 `/market`，depth / bookTicker 走 `/public`

测试里在这些样本之上做的改动（造缺口、改序号、改成数组形状）都在测试代码里写明，样本文件本身不改。
