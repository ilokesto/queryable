---
"@ilokesto/queryable": patch
---

Reduce intermediate tuple and iterator overhead when collecting keys from a lazy fused MAP/WHERE plan. Preserve callback execution, original keys, iterator cleanup, and existing public API.
