---
"@ilokesto/queryable": patch
---

Reduce wide sequence PICK lookup and tuple allocation costs using one ordered lookup, preserving request order, missing and duplicate keys, stored undefined, and full upstream consumption.
