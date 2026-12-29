// SPDX-License-Identifier: GPL-3.0-only
//! 单线程的断点查看：在第 bar 根、第 line 行执行前停下，抄下变量就结束这次运行。
//! 上游的 DebugSession 要另开线程等人点“继续”，wasm32-unknown-unknown 没有线程；它底下的 DebugRuntime 是同步回调，这里直接用。
//! 换一根、换一行就重跑一遍。
use std::sync::{Arc, Mutex};

use crate::pine::compiler::program::CompiledProgram;
use crate::pine::debug::{
    BreakpointSpec, BreakpointState, DebugControl, DebugOptions, DebugRuntime, Debugger, Group, SourceMap, Stop,
    StopView, compile_breakpoints,
};
use crate::pine::debug::Resume;

pub type Captured = Arc<Mutex<Option<serde_json::Value>>>;

struct Capture(Captured);

impl Debugger for Capture {
    fn stopped(&mut self, stop: &Stop, view: &mut StopView<'_>) -> Resume {
        // 脚本在停到断点之前就出错时，错误照常往外报，这里不记。
        if !matches!(stop.reason, crate::pine::debug::StopReason::Breakpoint(_)) {
            return Resume::Stop;
        }
        let groups: Vec<_> = view
            .variables(stop.depth - 1)
            .into_iter()
            .filter(|group| group.group != Group::BuiltIn)
            .map(|group| {
                let variables: Vec<_> = group
                    .variables
                    .iter()
                    .map(|v| {
                        serde_json::json!({ "name": v.name, "value": v.assigned.then_some(&v.value), "type": v.type_name })
                    })
                    .collect();
                serde_json::json!({ "group": group.group.title().to_ascii_lowercase(), "variables": variables })
            })
            .collect();
        let bar = view.bar();
        let value = serde_json::json!({
            "line": stop.location.map(|location| location.line),
            "bar_index": stop.bar_index,
            "time": bar.time_ms,
            "groups": groups,
        });
        if let Ok(mut slot) = self.0.lock() {
            *slot = Some(value);
        }
        Resume::Stop
    }
}

/// 建一个停在 (line, bar) 的调试器；这一行没有可停的语句时交回原因。
pub fn breakpoint(program: &CompiledProgram, line: usize, bar: usize) -> Result<(DebugRuntime, Captured), String> {
    let map = Arc::new(SourceMap::build(&program.statements));
    let breakpoints = vec![BreakpointSpec {
        condition: Some(format!("bar_index == {bar}")),
        ..BreakpointSpec::line(1, line)
    }];
    let (_, statuses) = compile_breakpoints(&breakpoints, &map);
    if let Some(reason) = statuses.into_iter().find_map(|status| match status.state {
        BreakpointState::Unresolved(reason) | BreakpointState::Invalid(reason) => Some(reason),
        BreakpointState::Verified { .. } => None,
    }) {
        return Err(reason);
    }
    let captured = Captured::default();
    let runtime = DebugRuntime::new(
        map,
        Box::new(Capture(captured.clone())),
        DebugControl::default(),
        DebugOptions { stop_on_entry: false, breakpoints },
    );
    Ok((runtime, captured))
}
