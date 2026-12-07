# Team communication display

English | [中文](2026-12-05-chat-team-activity-design.zh.md)

## Design

The main Chat contains a team communication area after the coordinator's transcript. Each actual member message displays its role, optional recipient and Markdown body, such as “Product manager: …”, in oldest-to-newest order. Member execution states remain distinct from messages. The Team view retains assignments, tasks, participant filtering and the full activity feed. Both views share history, pagination, recoverable errors and source-conversation links. The bounded communication area follows new messages near its bottom and preserves the position while reading earlier entries.

The team-workspace Client reuses its Session-owned history reader in both views. History exposes public assistant text and peer message bodies, excluding reasoning and internal assignment envelopes. Messages retain the existing 2,048-character excerpt limit; source links open complete conversations. The complete requirements proposal comes from the current review projection, with revision-checked approval and return controls outside its bounded Markdown document.

The coordinator assigns product, project and architecture planning to configured members, collects their prototype, delivery and technical proposals, and requests the user's approval before execution. Members clarify questions directly; unresolved decisions return through the coordinator to the user. The coordinator owns actual dispatch. These instructions reuse existing tools and approval enforcement; proposal completeness is model-guided. Displaying communication does not copy peer histories into other model contexts, and member context budgets remain independent.
