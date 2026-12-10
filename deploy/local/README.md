# Isolated local Web instance

English | [中文](README.zh.md)

Run the Web profile from this checkout with its own SQLite login, profile, conversations and logs. From the repository root, use PowerShell 7.4 or newer and put a supported Node.js version on `PATH`. Install dependencies using the [development setup](../../docs/development.md). Node.js `^24.22.3 || >=26.13.1` is required.

## Initialize the administrator

Start the instance and open the local Web page. When the account database is empty, enter and confirm a password for the fixed `admin` account in the initialization form. There is no default password. The authentication plugin creates `.dsh-local/auth/accounts.sqlite` and stores a salted password hash. After initialization, the page presents the login form. Existing accounts continue to use their saved passwords.

## Start and stop

```powershell
./deploy/local/start.ps1 -Check
./deploy/local/start.ps1
./deploy/local/stop.ps1
```

Use `-Check` to inspect the resolved launch configuration. After startup, open [the local Web page](http://127.0.0.1:3185/) and sign in with the SQLite account. The launcher starts `dsh --profile web` with an overlay that loads password authentication from this checkout’s source. The stop script checks the recorded process and port before ending its process tree.

The default runtime uses `.dsh-local/home` for DSH state, `.dsh-local/agents` for user skills and `.dsh-local/logs` for Web logs. It also keeps Node, npm and pnpm caches and temporary files under the runtime directory. The launcher sets these paths in the child environment and inherits the system’s Windows app and user home paths.

To use another directory, pass the same `-RuntimeRoot` to both scripts; the new runtime has its own browser initialization and `auth/accounts.sqlite`. Set `-Port` if the default port is occupied. For browser automation, pass `-BrowserPicker` at startup to use the in-page directory picker.
