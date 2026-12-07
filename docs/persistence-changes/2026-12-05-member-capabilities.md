---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-05-member-capabilities

English | [中文](2026-12-05-member-capabilities.zh.md)

## Summary

Adds optional member descriptions, enabled state and private skills/MCP definitions, with required accepted-resource events for new configurations and member conversations.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-member-capabilities
baseline: false
changes:
  - root: "event:workspace-team/capabilities"
    previous: null
    after: "e26d4d1161deed50660a135188527d7494956124da9379471a9369e21bf398f5"
    decision: same-version
  - root: "event:workspace-team/configure"
    previous: "2026-12-05-role-team-workspace"
    after: "7d3acbd2d1d39cf5ee5eda59f5c90b0ab3c574df7600bb7e0fa481aca23eee9c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Legacy rosters without these fields remain valid and keep shared capability inheritance. A required workspace-team/capabilities discriminator precedes configurations using the added fields and the first child request, so older Session readers refuse unsupported resource semantics. Current readers restore the accepted child snapshot from profile storage, compare its recorded marker, and reject missing or inconsistent accepted resources. New optional member fields do not change already accepted conversations; resolved credential values are never recorded.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/team/team-workspace/tests/workspace.spec.ts packages/team/team-workspace/tests/recovery.spec.ts packages/team/tool-team-workspace/tests/workspace-tools.spec.ts: 30 tests passed, including private skill/MCP isolation, pre-request assembly, credential references, cold restoration, initialization failure and disposal during first-marker persistence. Core Session required-event refusal tests passed in the focused message-projections check.

<a id="dev-note"></a>
## Dev Note

None.
