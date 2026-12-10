---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-07-company-organization-reviews

English | [中文](2026-12-07-company-organization-reviews.zh.md)

## Summary

Adds required events for accepted company organization snapshots and scoped deliverable reviews.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-company-organization-reviews
baseline: false
changes:
  - root: "event:workspace-team/deliverable-review"
    previous: null
    after: "e448d78f6ac75296e52315394b346884b01d19eaf04e7b0c535cc9c97ea2385a"
    decision: same-version
  - root: "event:workspace-team/organization"
    previous: null
    after: "17b72303845871951547db41bd891d27bd455bef533abef9f2010318af68cd32"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Readers that do not recognize either required event refuse the affected Session before reading or writing it. Updated readers replay legacy roster and review events unchanged. A decision retains its proposal event type and the exact recorded scope and artifacts. Organization snapshots retain accepted department responsibilities and member references across reopening. The projection rebuilds earlier checkpoints from the log. The Session writer and SQLite schema versions stay the same.

<a id="verification"></a>
## Verification

The team-workspace workspace.spec.ts and recovery.spec.ts suites passed 33 tests. They cover department snapshots in newly created and reopened Sessions, recorded department responsibilities in member assignments, restoration of approved scoped deliverables, and decisions for legacy pending reviews.

<a id="dev-note"></a>
## Dev Note

None.
