---
kind: upgrade-guide
description: "DSH routes XLX store business requests by intent when clients omit the role filter."
---

# XLX store assistant routing

English | [中文](guide.zh.md)

## Change

`dsh_store_message` routes requests without a `role` through the lead agent. It can return `clarify_intent` in place of `select_role`. The lead only considers enabled assistants granted to the account. Clients that pass `role` still restrict the selection to that role.

## Migration

1. Update XLX Auth and XLX Agent Team together.
2. Send `question` to `dsh_store_message`. Ask the user for more detail on `clarify_intent`. On `select_stores`, resubmit the question with the user's selected store IDs.
3. Check routing with an authorized account by asking a question that matches one of its assistants' responsibilities.
