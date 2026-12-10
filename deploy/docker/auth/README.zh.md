# Docker 密码认证

[English](README.md) | 中文

部署 overlay 在标准 Web profile 中启用此认证提供方，并禁用 `authentication-token` 和 `remote-connection`。账号与浏览器会话凭据的哈希值存放在 `/data/auth` 下的独立 SQLite 文件中。

设置绝对路径 `databasePath` 和以 `/` 结尾的完整 `publicUrl`。公网部署须使用 HTTPS。HTTP 须使用 `127.0.0.1` 或 `[::1]` 等回环 IP 地址。Web profile 必须信任所配置的主机。通过反向代理提供公开路径时，代理保留原始 `Host` 请求头，并在转发前移除公开路径前缀。

上级目录的 `build.ps1` 将 `index.ts` 构建为 `password-auth.js`，将 `provision.ts` 构建为 `provision.js`，并包含共用的存储模块。运行时依赖来自已安装的 DSH 发行包。请使用支持 `node:sqlite` 的 Node.js 24.22.3 或更新版本。

使用空账号库启动，打开 Web 页面初始化固定账号 `admin`。自行输入并确认密码，没有预置密码。初始化最多提交成功一次。存在账号后，初始化入口关闭，已有账号保留已设置的密码。受保护的应用资源和 RPC 在登录前始终不可访问。

公网地址初始化还需要数据库旁私有文件中的一次性安装码，默认路径为 `/data/auth/accounts.sqlite.setup-key`，文件权限为 `0600`。请在服务器上私下读取并填写到初始化表单。安装码不会出现在页面、日志或镜像中，初始化后失效。`http://127.0.0.1:3185/` 等字面回环地址不需要安装码。

显式维护账号时，以数据目录所有者身份运行 `provision.js /data/auth/accounts.sqlite ACCOUNT_NAME`。关闭终端回显，通过私密标准输入传递密码。此命令可创建账号，或重置其密码并撤销该账号的会话。

根页面显示原生初始化或登录表单，并设置 `Referrer-Policy: same-origin`。`POST /setup` 保存密码后返回登录页。成功执行 `POST /login` 后，服务会设置限于对应路径的 `HttpOnly`、`SameSite=Strict` Cookie，并重定向到根页面。当 `publicUrl` 使用 HTTPS 时，Cookie 还包含 `Secure` 属性。`POST /setup`、`POST /login` 和 `POST /logout` 都要求 `Host` 和 `Origin` 请求头与 `publicUrl` 匹配。注销会撤销浏览器凭据。注销或会话到期时，已打开的 WebSocket 会关闭。

使用 `sessionLifetimeMs` 设置会话有效期，使用 `minLoginIntervalMs` 设置密码尝试间隔，使用 `maxConcurrentLogins` 设置并行校验数，上限为 2。认证提供方限制表单大小和读取时间。每个密码使用独立的随机 32 字节盐和 scrypt 算法计算哈希，参数为 N=32768、r=8、p=3。SQLite 存储 32 字节浏览器凭据的 SHA-256 哈希。数据库结构版本为 1，文件权限为 0600。

表单支持中文和英文、键盘导航、窄屏，以及浅色和深色主题偏好。
