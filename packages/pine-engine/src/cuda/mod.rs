// SPDX-License-Identifier: AGPL-3.0-only
//! 阶段 B：运行时 CUDA 核函数代码生成、NVRTC 编译、二层 PTX 缓存、显存自动分批与 Praxis CPU 抽样仲裁。

pub mod arbiter;
pub mod cache;
pub mod codegen;
pub mod layout;
pub mod runtime;

pub use arbiter::{
    ArbiterConfig, ArbiterMismatch, ArbiterVerdict, compare_summary, locate_first_diverging_bar,
    select_sample_indices, verify_gpu_batch,
};
pub use cache::{PtxCache, PtxCacheOrigin, PtxCacheStats, sha256_hex};
pub use codegen::{GeneratedCudaKernel, emit_cuda_kernel};
pub use layout::{
    DEFAULT_GPU_HIST_CAP, GpuBarArrays, GpuBrokerCaps, GpuParamTable, GpuSummary, TAG_BOOL,
    TAG_FLOAT, TAG_INT, TAG_NA, TAG_STR, VramBatchPlan, plan_vram_batches, source_field_code,
};
pub use runtime::{
    CudaDeviceInfo, CudaError, CudaExecutionReport, CudaRunConfig, probe_cuda_device,
    run_batch_auto, run_batch_cuda_strict,
};
