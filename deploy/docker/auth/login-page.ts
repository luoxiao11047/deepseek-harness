/** Standalone, script-free password form with locale-owned text. */
const copy = {
  zh: {
    title: '登录 DeepSeek Harness', username: '账号', password: '密码', submit: '登录',
    invalid: '账号或密码错误', busy: '登录请求过于频繁，请稍后重试', unavailable: '登录服务暂时不可用，请稍后重试',
  },
  en: {
    title: 'Sign in to DeepSeek Harness', username: 'Account', password: 'Password', submit: 'Sign in',
    invalid: 'Incorrect account or password', busy: 'Too many sign-in attempts. Try again shortly.',
    unavailable: 'Sign-in is temporarily unavailable. Try again shortly.',
  },
} as const

/** Failure states use fixed text and never interpolate request data. */
export type LoginNotice = 'invalid' | 'busy' | 'unavailable'

/**
 * Render a responsive native form without executable scripts or external resources.
 * @param notice - optional fixed failure message.
 * @param language - supported page locale, defaulting to Chinese.
 * @returns complete HTML document.
 */
export const renderLoginPage = (notice?: LoginNotice, language: 'zh' | 'en' = 'zh'): string => {
  const text = copy[language]
  return `<!doctype html>
<html lang="${language === 'zh' ? 'zh-CN' : 'en'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${text.title}</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:system-ui,sans-serif;background:#f6f7f8;color:#202124}
main{width:100%;max-width:360px}h1{font-size:22px;font-weight:500;margin:0 0 32px}form{display:grid;gap:20px}label{display:grid;gap:8px;font-size:14px}
input,button{width:100%;min-height:44px;border:1px solid #9ca3af;border-radius:8px;font:inherit;padding:10px 12px;background:#fff;color:inherit}
button{background:#315feb;color:#fff;border-color:#315feb;font-weight:500;cursor:pointer}button:hover{background:#254ecd}input:focus-visible,button:focus-visible{outline:3px solid #87a7ff;outline-offset:2px}
[role=alert]{min-height:20px;margin:0;color:#ba1b1b;font-size:14px}
@media(prefers-color-scheme:dark){body{background:#191b1f;color:#eceef2}input{background:#25282e;border-color:#737b89}[role=alert]{color:#ffb4ab}}
</style></head><body><main><h1>${text.title}</h1>
<form method="post" action="./login">
<label for="username">${text.username}<input id="username" name="username" autocomplete="username" maxlength="128" required autofocus></label>
<label for="password">${text.password}<input id="password" name="password" type="password" autocomplete="current-password" maxlength="1024" required></label>
<p role="alert">${notice === undefined ? '' : text[notice]}</p><button type="submit">${text.submit}</button>
</form></main></body></html>`
}
