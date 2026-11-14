---
kind: upgrade-guide
description: "XLX Auth reads Doris store directory settings from database.json."
---

# XLX Auth store directory configuration

English | [中文](guide.zh.md)

## Change

XLX Auth loads Doris store directory settings from `database.json` next to the plugin's `index.js`. Startup rejects the old inline `storeDirectory` key.

## Migration

1. Move the existing `database.json` from the account configuration directory to the installed plugin directory next to `index.js`. For source checkouts, use `plugins/xlx-auth/database.json`. If the account configuration has an inline `storeDirectory` object, copy its fields to the top level of the new file and remove the inline key.
2. Restart Web. If the directory was never configured, skip the file move.
3. As an administrator, open **User permissions → Manage users**, select a user's **Store access** action, and verify that **Add stores** loads the directory.
