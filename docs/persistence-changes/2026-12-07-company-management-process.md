---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-07-company-management-process

English | [中文](2026-12-07-company-management-process.zh.md)

## Summary

Adds required company management and process events, with delegation and process-attempt metadata for assignments. Process records retain work awaiting human confirmation and its exact task evidence.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-07-company-management-process
baseline: false
changes:
  - root: "event:workspace-team/assignment"
    previous: "2026-12-07-staged-team-delivery"
    after: "39af759f12518f8d2783680b883f27e166289a55ad48962140daef9edcad1410"
    decision: same-version
  - root: "event:workspace-team/management"
    previous: null
    after: "f1482879732204134a489c8719e313b2630ab95f4e86b5b672eeda26996ca885"
    decision: same-version
  - root: "event:workspace-team/organization"
    previous: "2026-12-07-company-organization-reviews"
    after: "d50c4fd97f2d9f44f0c90e87a236ce9e57989697ace7e1c891fd2ab1cb53a9f3"
    decision: same-version
  - root: "event:workspace-team/process"
    previous: null
    after: "5a4f4db4c300e7811718445dc5bacab9ada52d6dd5467f77e3fa5c9947be273f"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The writer saves and flushes the required management event for manager settings, department heads, avatars and templates. The legacy organization type can express optional head and avatar fields. The writer uses the management event for those fields. Workflow assignments require the logged, accepted process version and attempt. Work awaiting confirmation records evidence with task IDs and revisions. After rework, an unaffected activity can retain the original assignment attempt so that the service uses the existing work. Older process records without the optional fields retain their original routing and approval behavior. A reader missing the required event names refuses the affected Session before interpreting or changing its log. Updated readers retain older organizations, reviews and assignments. The projection rebuilds earlier checkpoints from the log. The Session writer and SQLite schema versions stay the same.

<a id="verification"></a>
## Verification

The team-workspace workspace.spec.ts and recovery.spec.ts suites passed 44 tests, including head delegation, avatar reference access, task confirmation, stale evidence refusal and recovery without duplicate dispatch after failure and return. The tool workspace suite passed 20 tests, including proposals with result confirmation on the work activity. The JSONL current-event-admission.spec.ts suite passed 9 tests covering required-event refusal and preservation of stored bytes and file identity.

<a id="dev-note"></a>
## Dev Note

None.
