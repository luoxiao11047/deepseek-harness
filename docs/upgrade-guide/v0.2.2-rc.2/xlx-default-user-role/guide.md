---
kind: upgrade-guide
description: "XLX Auth uses user as the default role code for ordinary users."
---

# XLX Auth default user role

English | [中文](guide.zh.md)

## Change

XLX Auth initializes `admin` and `user`. On upgrade, it moves `member` to `user` with the same assigned accounts, permissions, and grants. If `user` already exists, both roles keep their existing assignments and grants.

## Migration

1. Back up the XLX Auth SQLite account database, upgrade `dsh-xlx-auth`, and restart Web. Restore the backup before running the previous plugin version.
2. In **User permissions → Manage roles**, check the `user` role and its grants. Where `member` was migrated, update scripts that refer to its old role code to use `user`.
