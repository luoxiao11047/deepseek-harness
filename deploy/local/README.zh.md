# 本地独立 Web 实例

[English](README.md) | 中文

从当前仓库运行 Web profile，使用独立的 SQLite 登录账号、profile、会话和日志。请在仓库根目录使用 PowerShell 7.4 或更新版本，并将受支持的 Node.js 加入 `PATH`。按[开发环境设置](../../docs/development.zh.md)安装依赖。需要 Node.js `^24.22.3 || >=26.13.1`。

## 创建登录账号

首次运行时，将 `local` 换成所需的账号名，并在掩码提示中输入密码。初始化脚本从标准输入读取密码，将加盐哈希保存到 `.dsh-local/auth/accounts.sqlite`。

```powershell
$dshAccountDb = Join-Path $PWD.Path '.dsh-local/auth/accounts.sqlite'
(Read-Host -MaskInput 'DSH password') | node --import tsx/esm ./deploy/docker/auth/provision.ts $dshAccountDb local
```

## 启动和停止

```powershell
./deploy/local/start.ps1 -Check
./deploy/local/start.ps1
./deploy/local/stop.ps1
```

使用 `-Check` 查看解析后的启动配置。启动后打开[本地 Web 页面](http://127.0.0.1:3185/)，使用 SQLite 账号登录。启动器运行 `dsh --profile web`，并通过 overlay 从当前仓库源码加载密码认证。停止脚本先核对已记录的进程和端口，再结束对应的进程树。

默认使用 `.dsh-local/home` 存放 DSH 数据、`.dsh-local/agents` 存放用户技能、`.dsh-local/logs` 存放 Web 日志。Node、npm、pnpm 的缓存和临时文件也位于运行目录下。启动器仅在子进程环境中设置这些路径，并继承 Windows 系统应用与用户主目录的路径。

若使用其他运行目录，请创建该目录自己的 `auth/accounts.sqlite`，并给启动和停止脚本传入相同的 `-RuntimeRoot`。默认端口被占用时，使用 `-Port` 指定其他端口。Web 自动化启动时可传入 `-BrowserPicker` 启用页内目录选择器。
