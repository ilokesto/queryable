---
"@ilokesto/queryable": patch
---

Reduce redundant preparation allocations for lazy WHERE and MAP plans while preserving direct single-stage traversal and fused multi-stage consumption.
