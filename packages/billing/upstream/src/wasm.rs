//! WebAssembly 出口：不用 wasm-bindgen，输入是指针加长度的 JSON；
//! 调用返回 0 表示成功、1 表示失败，结果（或 {"error": ...}）用 kb_out_ptr / kb_out_len 读，下一次调用前有效。

use crate::json::{Host, Op};

pub struct Handle {
    host: Host,
    out: Vec<u8>,
}

#[unsafe(no_mangle)]
pub extern "C" fn kb_alloc(len: u32) -> *mut u8 {
    let mut buffer = vec![0u8; len as usize].into_boxed_slice();
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// # Safety
/// `pointer` 与 `len` 是 kb_alloc 给的那一对。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn kb_free(pointer: *mut u8, len: u32) {
    if !pointer.is_null() {
        drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(pointer, len as usize)) });
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn kb_engine_new() -> *mut Handle {
    Box::into_raw(Box::new(Handle { host: Host::new(), out: Vec::new() }))
}

/// # Safety
/// `handle` 是 kb_engine_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn kb_engine_drop(handle: *mut Handle) {
    if !handle.is_null() {
        drop(unsafe { Box::from_raw(handle) });
    }
}

/// # Safety
/// `handle` 是 kb_engine_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn kb_out_ptr(handle: *const Handle) -> *const u8 {
    unsafe { &*handle }.out.as_ptr()
}

/// # Safety
/// `handle` 是 kb_engine_new 给的、还没 drop 的指针。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn kb_out_len(handle: *const Handle) -> u32 {
    unsafe { &*handle }.out.len() as u32
}

unsafe fn run(handle: *mut Handle, op: Op, input: *const u8, len: u32) -> u32 {
    let handle = unsafe { &mut *handle };
    let input = if len == 0 { &[][..] } else { unsafe { std::slice::from_raw_parts(input, len as usize) } };
    match handle.host.call(op, input) {
        Ok(out) => {
            handle.out = out;
            0
        }
        Err(error) => {
            handle.out = serde_json::to_vec(&serde_json::json!({ "error": error.message, "kind": error.kind })).unwrap_or_default();
            1
        }
    }
}

macro_rules! export {
    ($name:ident, $op:expr) => {
        /// # Safety
        /// `handle` 是 kb_engine_new 给的、还没 drop 的指针；`input` 与 `len` 是 kb_alloc 里写好的 JSON。
        #[unsafe(no_mangle)]
        pub unsafe extern "C" fn $name(handle: *mut Handle, input: *const u8, len: u32) -> u32 {
            unsafe { run(handle, $op, input, len) }
        }
    };
}

export!(kb_load_catalog, Op::LoadCatalog);
export!(kb_set_budgets, Op::SetBudgets);
export!(kb_replay, Op::Replay);
export!(kb_begin, Op::Begin);
export!(kb_settle, Op::Settle);
export!(kb_release, Op::Release);
export!(kb_reconcile, Op::Reconcile);
export!(kb_abandon, Op::Abandon);
export!(kb_budget_status, Op::BudgetStatus);
export!(kb_statement, Op::Statement);
