---
kind: upgrade-guide
description: "Older Session readers reject logs that require per-Agent context budgets."
---

# Per-Agent context budget readers

English | [中文](guide.zh.md)

## Change

An explicit Agent context-window budget adds the required `context-budget/required` event before budget-bearing roster, model-selection or request data. Builds that do not recognize this event refuse the Session rather than resuming with the model's full capacity. Sessions without explicit budgets retain their existing behavior. The [persistence record](../../../persistence-changes/2026-12-05-agent-context-budgets.md) describes compatibility and verification.

Each member keeps its own budget, history and compaction state. Omission in a member definition uses that member model's default. A budget must fit the selected model's declared capacity and leave room for its output reservation. An explicit budget also requires a request-admission provider; the shipped compaction backend provides estimated-token admission even when automatic compaction is disabled.

## Migration

1. Update every DSH installation that opens the same budget-bearing Session to a build recognizing `context-budget/required`. Keep the Session records intact; no manual conversion or deletion is needed.
2. In **Agents → Edit → Basics**, select a compatible **Context window**, or choose the model default. Changes to the global roster apply to new teams; existing teams retain their saved choices.
3. For a custom composition, mount the existing compaction and token-measurement services before using explicit budgets. Correct missing capacity or output metadata when validation rejects a choice; do not remove the required marker to bypass reader checks.
4. Reopen the member and confirm that its selected window remains saved. Inspect its next request's recorded effective context before resuming shared work.
