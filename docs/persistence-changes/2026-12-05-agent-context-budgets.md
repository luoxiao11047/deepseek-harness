---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-05-agent-context-budgets

English | [中文](2026-12-05-agent-context-budgets.zh.md)

## Summary

Persists each Agent's explicit context budget on model choices, request headers and role-team member models, with a required budget-semantics marker.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-agent-context-budgets
baseline: false
changes:
  - root: "event:context-budget/required"
    previous: null
    after: "a632e83982ebd82d43ce2d3d099f6055256e7ea9062e94ffbb7534d8bda52049"
    decision: same-version
  - root: "event:model/selection"
    previous: "2026-09-11-initial"
    after: "dba2210e7f9fabe64ec168c5da2f0bfa2afcf7eec78846ffc208c9905117951b"
    decision: same-version
  - root: "event:request/header"
    previous: "2026-09-16-session-format-v4"
    after: "318b5f2f245c32e29c1e5da074a7e53bd8d595f98597f1bd3dee62ae63c9b865"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: "2026-12-05-member-capabilities"
    after: "f0f28e3ef3f9b36522c7058620a530e5e1d4703c9a3b8375b4305c2528dd67b6"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing logs without context budgets retain their meaning and remain readable. Budget-bearing roots and child Sessions write context-budget/required before their first budget-bearing record. Older readers that lack that required event reject rather than discard the optional budget fields; budget-aware readers preserve pending selections, effective request contexts and cold-resumed member choices. Removing or clearing a budget leaves the required marker in the log. The Session writer version is unchanged.

<a id="verification"></a>
## Verification

Core owner: 75 focused files, 1822 tests passed and 1 existing skip across agent, agent-loop, session, llm and compaction-basic. Consumer owner: 12 focused files, 431 tests passed across subagent, team-workspace, session-controller and model-selection UI. pnpm exec vitest run packages/session/session-format-v3-to-v4/tests/validation.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts: 14 tests passed, including refusal with older known-event vocabulary and unchanged no-budget admission.

<a id="dev-note"></a>
## Dev Note

None.
