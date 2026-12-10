# Staged team delivery implementation plan

English | [中文](2026-12-07-staged-team-delivery.zh.md)

> **For agentic workers:** Use subagent-driven-development to implement and review each independent unit, preserving the current isolated checkout and existing user changes.

**Goal:** Deliver visible architecture diagrams, product prototypes, three human approval stages and a repair/acceptance loop in the main message panel.

**Architecture:** Extend the existing team service and projection, reuse its actual message history and dispatch guards, and render artifacts through an inline factory owned by the existing HTML preview package. Keep model calls, the execution loop and sandbox policy unchanged.

**Tech Stack:** TypeScript, Cordis, React, Zod, the current HTML iframe renderer and the existing Vitest/snapshot/build lanes.

**Spec:** [Approved design](../specs/2026-12-07-staged-team-delivery-design.md).

## Global constraints

- Work in the selected repository checkout on the existing `codex/role-team-collaboration` branch; preserve its dirty baseline and private runtime.
- Use Node 24.22.3 from CodexPrimaryRuntime; retain the isolated local home and port 3185.
- Capability edits stay within the approved team service files, team tool entry and generated known-event list. Do not change loop, model routing, existing permissions, skills, MCP or sandbox policy.
- Architecture and prototype planning generate serialized deliverables without new filesystem or command tools. Boss remains the actual dispatcher.
- Review explanations, artifact HTML and acceptance reports have an aggregate 65,536-character bound.
- Extend existing test files and remove task-created temporary QA files and test-only dependencies. Do not commit, push or deploy.

## Review focus

- A legacy approval cannot become a staged approval; older readers must refuse the required workflow marker.
- A changed architecture/prototype or repair round must invalidate stale approvals, assignments and acceptance reports.
- A failed projection, uncertain delivery, unfinished task or running execution member must not authorize final acceptance.
- Complete HTML stays in an opaque iframe and respects the existing interactive-preview preference; source changes dispose the old frame.
- Cross-session dialogue must remain real, ordered and deduplicated, without copying private histories into model contexts or losing the main reading position.

## Tasks

### 1. Stage data, projection and operation enforcement

Files: `packages/team/team-workspace/src/{types.ts,schemas.ts,projection.ts,index.ts,history.ts}` and existing `tests/{workspace,recovery}.spec.ts`.

Interface: optional review `stage`, `baseRevision`, `artifacts`, `reports`, `deliveryRound`; optional view `delivery` containing version, round and approved architecture/prototype; assignment `planningStage`, `workKind` and server-owned round.

- [x] Add failing behavior cases for wrong-stage/stale references, required artifacts, the full acceptance cycle, stale reports and legacy replay.
- [x] Add the required adoption marker, checkpoint version 5, exact immutable decisions and aggregate payload validation.
- [x] Enforce staged planning and approved-prototype execution, round-bound completed acceptance tasks, final freeze and rejected-final repair.
- [x] Preserve idempotency, cold restore, Boss-only dispatch and readable decision acknowledgements; run the focused service tests.

### 2. Inline artifact preview

Files: document preview `src/client/html/` and its registration, existing HTML tests, owning documentation.

Interface: root-scoped `document.html.inline` factory with `html`, `title`, `documentId` and optional `interactive` props.

- [x] Add failing static/interactive, replacement and disposal tests in existing files.
- [x] Reuse the existing static document sanitizer and opaque interactive renderer without Host callbacks or related-file reads.
- [x] Preserve the accepted Coding Tools preference, add localized static-mode feedback and verify the original sidebar renderer.

### 3. Main-panel dialogue and staged review UI

Files: `ui-team-workspace/src/client/`, existing tests, narrow generic `ui-chat` extension declarations/rendering and tests, necessary package declarations.

Interfaces: the staged view from task 1 and the inline preview factory from task 2.

- [x] Add failing tests for placement with root conversation activity, flat role-attributed rows, shared history lifecycle and precise review controls.
- [x] Integrate real member rows into the main message scroll area through a generic chat extension; retain the Team view and source access.
- [x] Show the three architecture artifacts, full prototype, current acceptance reports and large previews with stage-specific approval labels.
- [x] Preserve exact revision locks, permission checks, new-proposal replacement, locale ownership and history pagination; run focused UI tests.

### 4. Model-facing coordination and integration records

Files: `tool-team-workspace/src/index.ts`, existing tool tests, generated event/tool/client catalogs, existing SDK snapshot expectations, persistence acknowledgement and upgrade documentation.

- [x] Add failing schema assertions, then expose the stage, artifact, report, assignment-purpose and revision fields through existing tools.
- [x] Update coordinator/member guidance for three gates, actual diagrams/prototypes, internal acceptance and repair rounds; retain tool masks and guards.
- [x] Regenerate required-event metadata and catalogs, acknowledge the persistence transition and update bilingual owners and recorded expectations.
- [x] Verify keyless replay, metadata freshness and the changed package interfaces.

### 5. Review and local verification

- [x] Review each completed unit for specification and code quality, resolve real findings and inspect the final scoped changes.
- [x] Run the relevant focused tests, source checks, production build and aggregate type checks against the latest artifacts.
- [x] Verify main-panel dialogue, artifact viewing and approval controls in an isolated real page without approving a user's pending proposal.
- [x] Remove owned temporary QA resources and report completed behavior, actual checks and any remaining environment limitations.
