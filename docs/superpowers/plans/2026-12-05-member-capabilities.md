# Member skills and MCP implementation plan

English | [中文](2026-12-05-member-capabilities.zh.md)

**Goal:** Implement the [approved member capability design](../specs/2026-12-05-member-capabilities-design.md) in the existing team collaboration worktree without committing or reverting existing work.

## Task 1 — Host configuration and assembly

- Extend team member types, validation, persistence and profile configuration with optional description, enabled state and member capabilities; retain existing independent model selection.
- Persist the accepted capability snapshot before initial dispatch and restore from that snapshot. Preserve shared capability inheritance and apply profile edits only to newly configured teams.
- Mount existing skill and MCP plugins on the accepted member's `agent.ctx` in a serial `agent/created` listener. Own all registrations, files and connections through the member lifetime.
- Validate ZIP contents and capability configuration, resolve credential references at runtime, and report missing resources and connection failures visibly.
- Verify member isolation, ordering, duplicate dispatch, cold recovery, disposal and secret-free durable data with focused behavior tests.

## Task 2 — Member configuration interface

- Add Basic, Instructions, Model, Skills and MCP sections to the member editor, including member enabled state and optional description.
- Add skill ZIP import, validation feedback, file-backed skill lists and independent switches.
- Add HTTP and STDIO MCP forms with applicable fields and credential references; preserve existing model selection and permission behavior.
- Verify narrow layouts, accessible controls, empty and error states, and the actual Host-backed flow; record the required GUI demonstration.

## Task 3 — Documentation and integration

- Update owning bilingual package documentation after checking the final source, and record affected persistence types with existing tooling.
- Update generated declarations and references through their generators after Host and UI changes converge.
- Run focused Host and UI checks, affected documentation checks, lint and artifact verification. Report only commands actually run and distinguish blocked checks.
- Review the final diff for forbidden capability-owner edits and plaintext secrets. Remove only temporary files and test-only dependencies created for this task; retain existing tests and user changes.

## Constraints

Do not modify the core agent loop, model providers, subagent provider, MCP client implementation or skill service implementation. Do not copy database, knowledge-base or store-business code. Do not silently omit invalid enabled resources. Do not store resolved secret values in Session events or team profiles. This plan records the user's approved scope and does not request another approval.
