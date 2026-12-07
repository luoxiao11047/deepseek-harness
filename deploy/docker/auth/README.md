# Docker password authentication

English | [中文](README.zh.md)

The deployment overlay enables this provider in the standard Web profile and disables `authentication-token` and `remote-connection`. Accounts and browser session digests live in a dedicated SQLite file under `/data/auth`.

Set the absolute `databasePath` and the full `publicUrl` ending in `/`. Use HTTPS for public deployments. HTTP requires a literal loopback address such as `127.0.0.1` or `[::1]`. The Web profile must trust the configured host. When a reverse proxy serves a public path, it preserves the original `Host` header and strips the public path before forwarding requests.

The parent `build.ps1` builds `index.ts` as `password-auth.js` and `provision.ts` as `provision.js`, including their shared storage module. Runtime dependencies resolve from the installed DSH distribution. Use Node.js 24.22.3 or newer with `node:sqlite` support.

Before startup, run `provision.js /data/auth/accounts.sqlite ACCOUNT_NAME` as the state-directory owner to create an account. Supply the password through private standard input with terminal echo disabled. The same command resets an existing account’s password and revokes its sessions.

The root page presents a native login form and sets `Referrer-Policy: same-origin`. Successful `POST /login` sets a path-scoped `HttpOnly`, `SameSite=Strict` cookie and redirects to the root page. The cookie also carries `Secure` when `publicUrl` uses HTTPS. Both `POST /login` and `POST /logout` require `Host` and `Origin` headers matching `publicUrl`. Logout revokes the browser credential. Logout and session expiry close open WebSockets.

Set `sessionLifetimeMs` for session lifetime, `minLoginIntervalMs` for spacing between password attempts, and `maxConcurrentLogins` for simultaneous checks, up to two. The provider limits form size and read time. Accounts use scrypt with N=32768, r=8, p=3 and a random 32-byte salt per password. SQLite stores SHA-256 digests of 32-byte browser credentials. The database uses schema version 1 and mode 0600.

The form supports Chinese and English, keyboard navigation, narrow viewports, and light and dark preferences.
