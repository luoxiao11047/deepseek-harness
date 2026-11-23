---
kind: upgrade-guide
description: "XLX Auth introduces account nickname storage and uses nicknames on OAuth pages and private workspaces."
---

# XLX account nicknames

English | [中文](guide.zh.md)

## Change

XLX Auth upgrades the account SQLite database to schema version 10 and adds the optional `users.nickname` column. OAuth confirmation pages and account-owned workspaces display the nickname. An account without a saved nickname has a system-generated display name. Usernames continue to identify accounts for sign-in and authorization.

## Migration

1. Back up the SQLite database named by `database` in the XLX Auth configuration before upgrading. Use that backup if you return to an earlier plugin version.
2. Start DSH with the updated XLX Auth plugin to migrate the database. Existing accounts, workspace records and session associations are retained. Account-owned workspace titles synchronize with their owners' nicknames.
3. Set a nickname in **User access → Manage users** and verify it on the OAuth page and the account's workspace.
