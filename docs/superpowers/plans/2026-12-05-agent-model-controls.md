# Agent model controls implementation plan

English | [中文](2026-12-05-agent-model-controls.zh.md)

> **For agentic workers:** Use subagent-driven-development for the independent owner tasks below.

**Goal:** Configure reasoning effort and independent context budgets inside each Agent editor, with durable and effective request behavior.

**Architecture:** Keep budgets separate from provider generation parameters; record Agent selections and use a shared LLM budget resolver for preparation, compaction and final admission. Preserve private Agent histories and reuse the public task board for concise shared results.

**Tech Stack:** Existing Cordis, TypeScript, React, Session projections and Vitest.

**Spec:** [Approved design](../specs/2026-12-05-agent-model-controls-design.md).

## Constraints

- No provider serializer changes or global model-capacity mutation.
- Preserve the existing dirty worktree and user settings; no commits or server deployment.
- Keep existing tests; add regressions to owner-local existing files. Remove temporary test files and test-only dependencies.
- Use the existing isolated local runtime after production verification.

## Task 1: Budget runtime and persistence

- [x] Extend core/agent selection and options with a shared ContextBudget.
- [x] Record budget intent beside request configuration and add required Session compatibility protection.
- [x] Extend LLM preparation with separately validated budget metadata; keep GenerateOptions free of budget values.
- [x] Apply effective budgets to compaction and final request admission, including same-model decreases and failure paths.
- [x] Exercise isolation, initial/resumed choices, output reservations and no-request failures in existing tests.

## Task 2: Member and catalog consumers

- [x] Preserve budget fields through subagent creation, inheritance, continuation and user model selection.
- [x] Validate and save member choices, write compatibility protection before configured rosters and initial child selections.
- [x] Expose declared capacity and output metadata in the model catalog without secrets.
- [x] Exercise strict parsing and cold recovery in existing owner tests.

## Task 3: Agent editor

- [x] Add model-dependent reasoning and context dropdowns in Basic information.
- [x] Keep defaults, unsupported states, existing unusual values, independent drafts and CAS protection.
- [x] Verify role cards, popup controls and narrow layouts against the actual local runtime.

## Task 4: Integration

- [x] Update owning bilingual documentation, persistence acknowledgement, SDK outputs and generated declarations.
- [x] Review the complete change, run focused behavior checks and the latest production build/check.
- [x] Verify saved choices survive restart, preserve the six configured roles and user's model choices, and clean temporary artifacts.
