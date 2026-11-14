/** Shared document layout for standalone account forms. */

const styles = `
  :root {
    color-scheme: light dark;
    --page: light-dark(#fff9f4, #1b1512);
    --glow: light-dark(#ffe3cd, #372217);
    --surface: light-dark(#fff, #231c18);
    --tint: light-dark(#fff1e5, #30221a);
    --ink: light-dark(#33251e, #fff2e7);
    --muted: light-dark(#70584b, #cdb4a3);
    --line: light-dark(#e9d8cd, #574136);
    --input-line: light-dark(#aa8f80, #9b7967);
    --accent: light-dark(#993806, #ffad7d);
    --action: light-dark(#a63c08, #ffad7d);
    --action-hover: light-dark(#853006, #ffc39f);
    --on-action: light-dark(#fff, #321506);
    --error: light-dark(#982821, #ffb4ab);
  }
  *, *::before, *::after { box-sizing: border-box; }
  body {
    min-block-size: 100vh; min-block-size: 100dvh; margin: 0; padding: clamp(16px, 4vw, 48px);
    display: grid; place-items: center; color: var(--ink);
    background: radial-gradient(ellipse at 12% 20%, var(--glow), transparent 54%), var(--page);
    font: 400 14px/1.55 system-ui, sans-serif;
  }
  main {
    inline-size: min(100%, 460px); min-inline-size: 0; padding: clamp(20px, 4vw, 40px);
    border: 1px solid var(--line); border-radius: 24px; background: var(--surface);
    box-shadow: 0 24px 60px #38230d18;
  }
  .page-heading { margin-block-end: 28px; text-align: center; }
  .connection { display: flex; align-items: center; justify-content: center; gap: 12px; margin-block-end: 16px; color: var(--muted); }
  .connection-mark {
    display: grid; place-items: center; min-inline-size: 48px; block-size: 42px; padding-inline: 9px;
    border: 1px solid var(--line); border-radius: 12px; color: var(--accent); background: var(--tint);
    font-weight: 500;
  }
  .connection-mark.product { border-color: transparent; color: var(--on-action); background: var(--action); }
  h1, p { margin: 0; }
  h1 { font-size: clamp(23px, 4vw, 28px); font-weight: 500; }
  .page-heading p { margin-block-start: 6px; color: var(--muted); }
  .fields { display: grid; gap: 14px; margin-block-start: 16px; }
  label { display: grid; gap: 6px; }
  input, button {
    min-block-size: 44px; min-inline-size: 0; padding: 9px 14px;
    border: 1px solid var(--line); border-radius: 10px; color: var(--ink); background: var(--surface); font: inherit;
  }
  input { inline-size: 100%; border-color: var(--input-line); }
  button { cursor: pointer; }
  button:hover { background: var(--tint); }
  .primary { border-color: transparent; background: var(--action); color: var(--on-action); font-weight: 500; }
  .primary:hover { background: var(--action-hover); }
  :is(input, button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .notice { padding: 12px 14px; border: 1px solid var(--error); border-radius: 10px; color: var(--error); overflow-wrap: anywhere; }
  @media (forced-colors: active) { .primary, .connection-mark.product { border-color: ButtonText; } }
`

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * @param {string} value Text or attribute value from an account or client.
 * @returns {string} Escaped HTML text.
 */
export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => entities[character])
}

/** @type {string} CSP for account documents with inline styles and same-origin forms. */
export const ACCOUNT_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

/**
 * @param {{title: string, heading: string, description?: string, content: string}} page Text and trusted body markup.
 * @returns {string} Standalone HTML document.
 */
export function accountPage({ title, heading, description, content }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>${styles}</style></head>
<body><main>
  <header class="page-heading">
    <div class="connection" aria-hidden="true">
      <span class="connection-mark product">DSH</span>
    </div>
    <h1>${escapeHtml(heading)}</h1>
    ${description ? `<p>${escapeHtml(description)}</p>` : ''}
  </header>
  ${content}
</main></body></html>`
}
