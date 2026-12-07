# Agent model controls design

English | [中文](2026-12-05-agent-model-controls-design.zh.md)

## Scope

Each configured Agent selects its own model, reasoning effort and context-window budget using dropdowns. Omission inherits model defaults. Reasoning choices come from the exact model's declared capabilities. Context choices stay within the declared model capacity and leave room for output; stored unusual values remain visible rather than silently replaced.

The user approved changes to team-workspace, core/agent, subagent, the model catalog API, LLM request preparation, agent-loop and compaction-basic, together with persistence, SDK, tests and documentation. Existing unrelated work and the user's live model bindings must be preserved.

## Budget ownership

A ContextBudget with a contextWindow token count belongs to one Agent's ModelSelection and AgentOptions. It is separate from LlmCallConfig and GenerateOptions: it must never become a provider request parameter. The request header records the selected budget, and prepared request context records its effective capacity. Request preparation and compaction share one validation path against the captured provider/model metadata and output reservation.

Each Agent owns its conversation, budget and compaction state. A shared model catalog remains capability metadata and is never mutated to apply one member's budget. The shared task board carries goals, plans, key conclusions and deliverables; private conversations, tool output and source material remain with their Agent. Reuse the existing board and communication tools.

## Persistence and failure

Restore budget choices before the first child request, including initial selections, pending changes and cold resumes. Add a required Session capability record before budget-bearing data so older readers refuse unsupported semantics. Logs without explicit budgets keep their existing behavior.

Reject unknown model capacity, a budget beyond capacity, or an unusable output reservation. Lowering a budget on the same model must trigger reevaluation. Compaction failure, disabled compaction or missing estimation services must not silently permit an explicit budget to be ignored. Final admission includes the new input, system prompt and tool updates. Token measurement is an estimate and is not an exact provider tokenizer guarantee.
