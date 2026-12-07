# Team activity presentation plan

English | [中文](2026-12-05-chat-team-activity.zh.md)

**Goal:** Show real role-attributed Agent communication and requirements approval in the main Chat, with the latest messages at the bottom.

**Architecture:** Share the Team-owned bounded history source across Chat and Team, render public member messages with shared Markdown primitives, and reuse revision-checked requirements decisions.

**Spec:** [Design](../specs/2026-12-05-chat-team-activity-design.md).

## Tasks

- [x] Add the generic Chat contribution position and the role-attributed team communication view.
- [x] Expose public assistant text and peer message bodies while suppressing internal assignment envelopes.
- [x] Reuse complete requirements and revision-checked decision controls in Chat and Team.
- [x] Guide members through planning, user approval, development handoff and escalation through the coordinator.
- [x] Verify ordering, bottom-follow behavior, history cancellation, approvals, focused tests, generated catalogs, production build/check and the isolated local page.

## Constraints

Preserve existing dirty work and user settings. The approved capability change is limited to tool-team-workspace coordination instructions and tool descriptions; retain existing approval enforcement, dispatch authority and independent contexts. History changes affect only the read-only display. Add regressions to existing test files and remove temporary QA files and test-only dependencies. Keep the isolated local runtime on port 3185. Do not commit, push or deploy to the remote server.
