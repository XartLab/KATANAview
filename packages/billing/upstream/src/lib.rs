#![deny(unsafe_code)]

mod budget;
mod catalog;
mod engine;
mod error;
mod event;
mod json;
mod money;
mod statement;
mod usage;
#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod wasm;

pub use budget::{Budget, Period};
pub use catalog::{Catalog, MAX_PRICE, ModelEntry, Price};
pub use engine::{Admission, BudgetStatus, Call, CallState, Engine, Outcome};
pub use error::Error;
pub use event::{Denial, Event, FORMAT_VERSION};
pub use json::{Failure, Host, Op};
pub use money::bucket_cost;
pub use statement::{Query, Row};
pub use usage::Usage;
