# Staged team delivery design

English | [中文](2026-12-07-staged-team-delivery-design.zh.md)

## Status

Approved for implementation by the user's instruction to continue after reviewing the stated scope. This design extends team delivery with architecture, prototype and final acceptance decisions. Existing conversations and approvals retain their recorded meaning until the team explicitly enters the new workflow.

## User workflow

1. The product manager, project manager and architect discuss the request through actual peer messages and produce product, project and technical architecture diagrams.
2. The coordinator submits the complete architecture package. The user approves it or requests changes.
3. After architecture approval, the product manager prepares a complete HTML prototype based on that exact architecture revision. The user previews and approves it or requests changes.
4. After prototype approval, the project manager and architect coordinate development and testing; the Boss remains the actual dispatcher.
5. Product, project and architecture members inspect the implementation. A failed internal acceptance returns to development and testing for repair and another review. Only three explicit passing reports can form a final acceptance package.
6. The user confirms the final package or returns it for repair and renewed internal acceptance. Final confirmation closes delivery; new development requires a new architecture or prototype proposal.

Developers and testers first clarify uncertainties with the project manager and architect. Unresolved decisions go to the user through the coordinator. Roles remain manually configured and free-text; the coordinator maps responsibilities to real roster identities rather than inventing missing members.

## Visible deliverables

Product architecture uses the supplied layered functional-map example as a visual reference. Project architecture shows deliverables, responsibilities and dependencies, using the [PMI work breakdown structure](https://www.pmi.org/blog/work-breakdown-structure) as a reference. Technical architecture shows system, application and storage responsibilities, using [C4 diagrams](https://c4model.com/diagrams) as a reference. These are different views, not copies of one diagram.

Architecture submissions contain three named, self-contained HTML/SVG artifacts with roster member identities. The prototype submission contains a self-contained HTML artifact. The review explanation remains Markdown. Complete artifacts belong to revisioned review data; bounded activity excerpts serve only as conversation indexes.

Chat and Team show the stage, exact revision, artifacts and user controls. Diagrams use a static preview and can open in a large view. Prototype interaction follows the existing accepted Coding Tools preference. HTML remains in the document preview owner's opaque iframe, without parent application access or a new Host file reader. A disabled interactive preference keeps the prototype static and visibly identifies that state. Confirmation controls remain outside the frame. The implementation does not change the existing sandbox policy or automatically alter preferences.

The main message panel shows real member dialogue and execution states alongside the corresponding conversation activity, using role-attributed rows and the main scroll area rather than a detached nested feed after all history. Chat and Team share the same history reader. New decision follow-ups contain readable acknowledgement text instead of a raw implementation JSON bubble; historical user-authored content is not rewritten or indiscriminately filtered.

## State and authorization

The workflow has three explicit review stages: `architecture`, `prototype` and `acceptance`. The projection retains the current approved architecture and prototype, in addition to the current review. A prototype cites its approved architecture revision; acceptance cites its approved prototype revision. Passing internal reports identify product, project and architecture reviewers from the roster and contain their evidence and conclusions. Structural validation does not claim that a model actually performed every check it describes.

Acceptance also cites the current delivery round. Execution assignments distinguish implementation from internal acceptance and retain their round. Starting repairs after internal acceptance work, or a user return, advances the round and invalidates its passing reports. Each final report references the corresponding completed acceptance task in the current round; a previous round's task or report cannot be resubmitted. Before final submission, related development, testing and acceptance tasks must have completed, dispatch outcomes must be known and execution members must have settled.

Planning assignments explicitly distinguish architecture from prototype preparation. Prototype preparation requires the current architecture approval. Planning continues to generate serialized deliverables in messages; it gains no filesystem or command tools. Execution assignments always cite the approved prototype revision, including repair work after a final acceptance rejection.

Submitting a new architecture clears downstream approvals. Submitting a new prototype clears the prototype approval. A pending final acceptance freezes subsequent execution calls; returning that acceptance permits repairs within the current approved prototype. Approved final acceptance freezes execution until a new proposal. Existing revision checks, task dependencies, accepted delivery markers and Boss-only dispatch remain enforced. Already issued operations are not automatically rolled back.

## Persistence and compatibility

A new required `workspace-team/delivery-workflow` event with `{version: 1}` records adoption before any staged assignment or proposal and is flushed before dispatch creates work. Adoption is irreversible within that Session and is not repeated on retries. Stage-less historical records keep legacy semantics before adoption; they do not count as the new architecture or prototype approval. Stage-less new operations are rejected after adoption.

The projection checkpoint advances from version 4 to 5 and rebuilds from durable events. Review decisions preserve the stage, artifacts, evidence and referenced revision exactly. Unknown or malformed workflow data fails visibly; mutating operations reject a failed projection. Older readers reject the unknown required event rather than acting on a stale approval. Persisted event and projection changes receive acknowledgement and upgrade documentation; no committed format generation is overwritten.

## Implementation scope

Capability changes are confined to `packages/team/team-workspace/src/{types.ts,schemas.ts,projection.ts,index.ts,history.ts}` and `packages/team/tool-team-workspace/src/index.ts`, plus the generated required-event list at `packages/core/session/src/known-event-types.ts`. The default loop, model routing, tool permissions, skills, MCP and sandbox policy are outside this change.

The document preview package owns an inline HTML component factory that reuses its existing static and interactive renderers. The team UI consumes that factory and owns stage-specific review controls and large previews. Existing tests, SDK expectations, recorded fixtures, type acknowledgements, generated catalogs and bilingual owning documentation accompany these changes. Temporary QA files and test-only dependencies are removed; existing user changes remain intact.

## Verification

Verify wrong-stage and stale-reference rejection, mandatory deliverables and passing reports, architecture/prototype invalidation, final rejection and repair, final completion, legacy replay, required-event downgrade rejection, cold restore and failed-projection containment. Verify readable role dialogue, full artifact previews, precise approval revisions, preview replacement and disposal, static/interactive modes and the absence of a new parent or Host capability. Run focused behavior and UI tests, a keyless recorded Session replay, relevant documentation and package checks, and the production artifact and aggregate checks. Inspect the isolated local page without changing a user's pending approval.
