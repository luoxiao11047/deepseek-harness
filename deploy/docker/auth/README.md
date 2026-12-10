# Docker password authentication

English | [中文](README.zh.md)

The deployment overlay enables this provider in the standard Web profile and disables `authentication-token` and `remote-connection`. Accounts and browser session digests live in a dedicated SQLite file under `/data/auth`.

Set the absolute `databasePath` and the full `publicUrl` ending in `/`. Use HTTPS for public deployments. HTTP requires a literal loopback address such as `127.0.0.1` or `[::1]`. The Web profile must trust the configured host. When a reverse proxy serves a public path, it preserves the original `Host` header and strips the public path before forwarding requests.

The parent `build.ps1` builds `index.ts` as `password-auth.js` and `provision.ts` as `provision.js`, including their shared storage module. Runtime dependencies resolve from the installed DSH distribution. Use Node.js 24.22.3 or newer with `node:sqlite` support.

Start with an empty account database and open the Web page to initialize the fixed `admin` account. Enter and confirm the password yourself; no password is preconfigured. Only one initialization can commit. Once an account exists, initialization closes and existing accounts retain their passwords. Protected application resources and RPC remain unavailable until login.

For a public URL, initialization also requires a one-time installation code from the private file next to the database: `/data/auth/accounts.sqlite.setup-key` with the default path. The file uses mode `0600`. Read it privately on the server and enter the code in the initialization form. The code is not included in the page, logs or image and becomes unusable after initialization. Literal loopback URLs such as `http://127.0.0.1:3185/` do not require this code.

For explicit account maintenance, run `provision.js /data/auth/accounts.sqlite ACCOUNT_NAME` as the state-directory owner. Supply the password through private standard input with terminal echo disabled. This command can create an account or reset its password and revoke its sessions.

The root page presents a native initialization or login form and sets `Referrer-Policy: same-origin`. Initialization through `POST /setup` returns to the login page after saving the password. Successful `POST /login` sets a path-scoped `HttpOnly`, `SameSite=Strict` cookie and redirects to the root page. The cookie also carries `Secure` when `publicUrl` uses HTTPS. `POST /setup`, `POST /login` and `POST /logout` require `Host` and `Origin` headers matching `publicUrl`. Logout revokes the browser credential. Logout and session expiry close open WebSockets.

Set `sessionLifetimeMs` for session lifetime, `minLoginIntervalMs` for spacing between password attempts, and `maxConcurrentLogins` for simultaneous checks, up to two. The provider limits form size and read time. Accounts use scrypt with N=32768, r=8, p=3 and a random 32-byte salt per password. SQLite stores SHA-256 digests of 32-byte browser credentials. The database uses schema version 1 and mode 0600.

The form supports Chinese and English, keyboard navigation, narrow viewports, and light and dark preferences.
