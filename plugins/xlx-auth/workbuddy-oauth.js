/** WorkBuddy cloud callback and machine request policy for the public MCP resource. */
const suffixes = ['workbuddy.cn', 'codebuddy.cn', 'workbuddy.ai']
const exactHosts = new Set(['copilot.tencent.com', 'staging-codebuddy.tencent.com'])
const clientNames = new Set(['WorkBuddy Connector', 'CodeBuddy'])
const publicMcpPath = '/dsh/mcp'

function cloudUrl(url) {
  return url?.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash
    && (exactHosts.has(url.hostname) || suffixes.some(domain => url.hostname.endsWith('.' + domain)))
}

/**
 * @param {URL} resource Protected MCP resource.
 * @returns {boolean} Whether this HTTPS resource accepts WorkBuddy cloud authorization.
 */
export function workBuddyResource(resource) {
  return resource.protocol === 'https:' && resource.pathname === publicMcpPath
}

/**
 * @param {URL} resource Protected MCP resource.
 * @param {string} name Registered client name.
 * @param {string[]} redirects Registered callback URLs.
 * @returns {boolean} Whether all callbacks belong to a supported WorkBuddy cloud client.
 */
export function workBuddyClient(resource, name, redirects) {
  return workBuddyResource(resource) && clientNames.has(name) && redirects.length > 0
    && redirects.every(raw => {
      const url = URL.parse(raw)
      return cloudUrl(url) && url.href === raw
    })
}

/**
 * Validate an origin and set CORS headers for approved machine endpoints.
 * @param {import('node:http').IncomingMessage} req Request with an optional browser Origin.
 * @param {import('node:http').ServerResponse} res Response before headers are sent.
 * @param {URL} resource Protected MCP resource.
 * @param {string} methods Advertised HTTP methods.
 * @returns {boolean} Whether the request came from an accepted origin.
 */
export function allowMachineOrigin(req, res, resource, methods) {
  const origin = req.headers.origin
  if (origin === undefined || origin === resource.origin) return true
  const url = URL.parse(origin)
  if (!workBuddyResource(resource) || !cloudUrl(url) || url.origin !== origin) return false
  res.setHeader('access-control-allow-origin', origin)
  res.setHeader('access-control-allow-methods', methods)
  res.setHeader('access-control-allow-headers', 'authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id')
  res.setHeader('access-control-expose-headers', 'www-authenticate, mcp-session-id, mcp-protocol-version')
  res.setHeader('vary', 'Origin')
  return true
}
