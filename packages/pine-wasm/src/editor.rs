// SPDX-License-Identifier: GPL-3.0-only
//! 上游 Pine Studio 里编辑器的符号解析（跳转定义、改名）：纯逻辑，只依赖引擎的词法与符号表。界面（egui）没搬。
#[path = "../upstream/src/pine_studio/editor/symbols.rs"]
pub mod symbols;
