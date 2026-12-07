---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-05-role-team-workspace

English | [中文](2026-12-05-role-team-workspace.zh.md)

## Summary

Records manually configured role-team rosters, exact requirements reviews and idempotent assignment checkpoints on the coordinator Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-role-team-workspace
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: null
    after: "086dae22293ad57503cc98f1fae077abb2deebc611b1fd5ba7c5bc1b41883ba4"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: null
    after: "320ada753c4ac8b18cfba44eb8db63343665e4d1f14528e533d77c5e78c10f32"
    decision: same-version
  - root: "event:workspace-team/review"
    previous: null
    after: "3dbe50f5b6b4a32d435d7a6c5192554bff35fc8c47fe07b919fd09d3fd8dd729"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing logs contain none of these new event discriminators and retain their prior meaning. New readers initialize an inactive empty role workspace for those logs. Readers without these discriminators reject a role-team log through the existing required-event check rather than silently dropping roster, approval or delivery authority. The writer version remains unchanged because event names distinguish the new records and unsupported readers refuse them safely.

<a id="verification"></a>
## Verification

The twelve team-workspace tests passed, including JSONL restart with independent model routing, concurrent dispatch and review decisions, real peer-message history, interruption, plugin replacement and task ownership revocation. The nine workspace-tool tests passed, including pending/stale approval denial and genuine peer-message recipient checks.

<a id="dev-note"></a>
## Dev Note

None.
