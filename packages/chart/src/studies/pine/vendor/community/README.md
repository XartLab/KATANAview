# 社区指标（MPL-2.0）

来源：deepentropy/lightweight-charts-indicators@33efa6f（v0.30.0）的 `src/community/`，是 TradingView 公开 Pine 脚本的移植。
每个文件保留原脚本名、作者署名与许可声明；许可证是原脚本的 Mozilla Public License 2.0，全文见同目录 `LICENSE`。
只搬文件头写明许可与 AGPL-3.0 兼容的；写「原脚本没写许可」、CC、查不到原脚本的不搬。
上游按原脚本声明许可，我们没有另外逐个打开 TradingView 上的脚本页面核对。

改过一处（跟上游升级时重做）：`pivot-points-high-low-multi-time-frame.ts` 的周期短于图表周期时按图表周期算，上游抛错。
