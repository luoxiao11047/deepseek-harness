/** Standalone, script-free account forms with locale-owned text. */
import { ADMIN_USERNAME } from './constants.ts'

const copy = {
  zh: {
    title: '登录 DeepSeek Harness', username: '账号', password: '密码', submit: '登录',
    invalid: '账号或密码错误', busy: '登录请求过于频繁，请稍后重试', unavailable: '登录服务暂时不可用，请稍后重试',
    initialized: '管理员已初始化，请使用设置的密码登录',
  },
  en: {
    title: 'Sign in to DeepSeek Harness', username: 'Account', password: 'Password', submit: 'Sign in',
    invalid: 'Incorrect account or password', busy: 'Too many sign-in attempts. Try again shortly.',
    unavailable: 'Sign-in is temporarily unavailable. Try again shortly.',
    initialized: 'The administrator is already initialized. Sign in with the password you set.',
  },
} as const

const setupCopy = {
  zh: {
    title: '初始化管理员', description: '首次使用，请为管理员账号设置密码', username: '管理员账号',
    password: '设置密码', confirmPassword: '确认密码', submit: '保存并进入登录',
    setupCode: '一次性安装码', setupCodeHint: '请在服务器的私有初始化文件中查看安装码',
    invalid: '初始化信息无效，请检查后重试', mismatch: '两次输入的密码不一致',
    busy: '初始化请求过于频繁，请稍后重试', unavailable: '初始化服务暂时不可用，请稍后重试',
  },
  en: {
    title: 'Initialize administrator', description: 'Set a password for the administrator account before first use.', username: 'Administrator account',
    password: 'New password', confirmPassword: 'Confirm password', submit: 'Save and sign in',
    setupCode: 'One-time installation code', setupCodeHint: 'Read the installation code from the private initialization file on the server.',
    invalid: 'Invalid initialization details. Check your entries and try again.', mismatch: 'Passwords do not match',
    busy: 'Too many initialization attempts. Try again shortly.', unavailable: 'Initialization is temporarily unavailable. Try again shortly.',
  },
} as const

/** Failure states use fixed text and never interpolate request data. */
export type LoginNotice = 'invalid' | 'busy' | 'unavailable' | 'initialized'

/** First-run failure states use fixed text without retaining submitted secrets. */
export type SetupNotice = 'invalid' | 'mismatch' | 'busy' | 'unavailable'

/** Wrap internally authored form markup in the shared responsive account page. */
const renderDocument = (title: string, language: 'zh' | 'en', form: string): string => {
  return `<!doctype html>
<html lang="${language === 'zh' ? 'zh-CN' : 'en'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${title}</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui,sans-serif;background:#f6f7f8;color:#202124}
main{width:100%;max-width:360px}h1{font-size:22px;font-weight:500;margin:0 0 32px}form{display:grid;gap:20px}label{display:grid;gap:8px;font-size:14px}
.hint{margin:0;font-size:14px;line-height:1.5}
input,button{width:100%;min-height:44px;border:1px solid #9ca3af;border-radius:8px;font:inherit;padding:10px 12px;background:#fff;color:inherit}
button{background:#315feb;color:#fff;border-color:#315feb;font-weight:500;cursor:pointer}button:hover{background:#254ecd}input:focus-visible,button:focus-visible{outline:3px solid #87a7ff;outline-offset:2px}
[role=alert]{min-height:20px;margin:0;color:#ba1b1b;font-size:14px}
@media(prefers-color-scheme:dark){body{background:#191b1f;color:#eceef2}input{background:#25282e;border-color:#737b89}[role=alert]{color:#ffb4ab}}
</style></head><body><main><h1>${title}</h1>
${form}
</main></body></html>`
}

/**
 * Render a responsive native form without executable scripts or external resources.
 * @param notice - optional fixed failure message.
 * @param language - supported page locale, defaulting to Chinese.
 * @returns complete HTML document.
 */
export const renderLoginPage = (notice?: LoginNotice, language: 'zh' | 'en' = 'zh'): string => {
  const text = copy[language]
  return renderDocument(text.title, language, `<form method="post" action="./login">
<label for="username">${text.username}<input id="username" name="username" autocomplete="username" maxlength="128" required autofocus></label>
<label for="password">${text.password}<input id="password" name="password" type="password" autocomplete="current-password" maxlength="1024" required></label>
<p role="alert">${notice === undefined ? '' : text[notice]}</p><button type="submit">${text.submit}</button>
</form>`)
}

/**
 * Render first-use password entry for the fixed administrator account.
 * @param notice - optional fixed failure message; submitted passwords and codes are never retained.
 * @param language - supported page locale, defaulting to Chinese.
 * @param requiresSetupCode - whether to request the installation code held in a private server file.
 * @returns complete HTML document with new-password fields and no embedded credentials.
 */
export const renderSetupPage = (notice?: SetupNotice, language: 'zh' | 'en' = 'zh', requiresSetupCode = false): string => {
  const text = setupCopy[language]
  const setupCode = requiresSetupCode
    ? `<label for="setup-code">${text.setupCode}<input id="setup-code" name="setupCode" type="password" autocomplete="off" aria-describedby="setup-code-hint" maxlength="128" required autofocus><span class="hint" id="setup-code-hint">${text.setupCodeHint}</span></label>`
    : ''
  return renderDocument(text.title, language, `<form method="post" action="./setup">
<p class="hint">${text.description}</p>
<label for="username">${text.username}<input id="username" name="username" value="${ADMIN_USERNAME}" readonly autocomplete="username"></label>
${setupCode}
<label for="password">${text.password}<input id="password" name="password" type="password" autocomplete="new-password" maxlength="1024" required${requiresSetupCode ? '' : ' autofocus'}></label>
<label for="confirm-password">${text.confirmPassword}<input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" maxlength="1024" required></label>
<p role="alert">${notice === undefined ? '' : text[notice]}</p><button type="submit">${text.submit}</button>
</form>`)
}
