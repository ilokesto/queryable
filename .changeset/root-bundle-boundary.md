---
"@ilokesto/queryable": patch
---

Separate root re-exports from synchronous prototype initialization so async-only, shape-only, Symbol-only and adapter-only consumers can tree-shake the unused synchronous engine without changing public exports or shared methods.
