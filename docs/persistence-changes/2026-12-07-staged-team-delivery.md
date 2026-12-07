---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-07-staged-team-delivery

English | [中文](2026-12-07-staged-team-delivery.zh.md)

## Summary

Adds staged architecture, prototype and final acceptance reviews with complete HTML artifacts, member acceptance reports and server-owned delivery rounds.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-staged-team-delivery
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: "2026-12-05-role-team-workspace"
    after: "bd90626f3c5f1affbc3508f27869cd57870ddf00d1025e5c57e345fa79d3a400"
    decision: same-version
  - root: "event:workspace-team/delivery-workflow"
    previous: null
    after: "085de1830961da172d78b1ebaa7d105a0bd1cbdd0a1ecec3313d7db5039ce294"
    decision: same-version
  - root: "event:workspace-team/review"
    previous: "2026-12-05-role-team-workspace"
    after: "fe7fec8c7972060030826309a5bbb741a71d192c53a5d524b8fd0af382ecab37"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Logs without workspace-team/delivery-workflow retain legacy review and assignment meaning. The required adoption marker is durably flushed before staged work; adoption cannot be removed or converted back to a legacy approval. Readers without this event name refuse both reads and writes before recovery or mutation, preserving the original file. New readers retain legacy parsing and require explicit stages after adoption. Optional review and assignment fields record exact approved baselines and current-round report references. No committed Session generation is moved, rewritten or removed; the Session writer version remains unchanged.

<a id="verification"></a>
## Verification

Vitest current-event-admission.spec.ts passed all 5 tests, including a simulated older catalog refusing the required workflow marker for read and write without changing bytes or inode. workspace-tools.spec.ts passed all 11 tests, including complete staged artifact submission and exact prototype baseline references. The keyless SDK role-team-review snapshot refreshed and replayed successfully.

<a id="dev-note"></a>
## Dev Note

None.
