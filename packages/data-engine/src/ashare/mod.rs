// SPDX-License-Identifier: AGPL-3.0-only
//! A 股盘面计算：情绪周期阶段、市场主线、异动边缘、情绪曲线、封板盘口、日线基础读数、重点资讯的归并（功能与口径照 tick-stock-panel，见各文件头），加给开发与测试用的模拟全市场。

pub mod abnormal;
pub mod basics;
pub mod cycle;
pub mod digest;
pub mod emotion;
pub mod events;
pub mod ladder;
pub mod mainline;
pub mod market;
pub mod news;
pub mod phase;
pub mod rotation;
pub mod seal;
pub mod sim;
pub mod tape;
pub mod turnover;
