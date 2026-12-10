---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-09-workflow-prepared-progress

English | [中文](2026-12-09-workflow-prepared-progress.zh.md)

## Summary

Adds the required workspace-team/process-prepared record for recoverable workflow progress decisions before visible publication.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-09-workflow-prepared-progress
baseline: false
changes:
  - root: "event:workspace-team/process-prepared"
    previous: null
    after: "a0d0242db4e17b5d323bf55175e74537651b695d7305247677a9173cc1810170"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing roster, management, review and process payloads remain unchanged. New readers accept existing logs. The new event discriminator is required, so readers without it refuse the Session instead of ignoring a decision checkpoint. The team workspace projection uses state version 8; incompatible caches rebuild from the log. Global company and department author settings resolve into existing roster and resource records and introduce no additional organization payload fields. The Session header version remains unchanged.

<a id="verification"></a>
## Verification

The focused team-workspace and client package run passed 8 files and 230 tests. Real service cases cover first-checkpoint failure without visible completion, retry, restart from only the prepared decision, stale task versions after the checkpoint, final notification failure, human confirmation, and full replay versus checkpoint suffix replay. The new event was refused before known-event catalog generation and accepted by the same recovery cases afterward. The SDK recovery scenario resumes through the shipped SDK profile without a new model turn.

<a id="dev-note"></a>
## Dev Note

None.
