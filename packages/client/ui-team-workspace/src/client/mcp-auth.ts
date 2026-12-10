/** Keep entered MCP keys outside the persisted roster draft. */
import { parseStringMap, type MemberMcp } from '@deepseek-ai/dsh-team-workspace/capabilities'

/** A newly allocated credential reference and its write-only value. */
export interface PendingMcpKey {
  reference: string
  value: string
}

/**
 * Read the strings the selected transport expands when connecting to this service.
 * @param server - configured server with validated JSON header and environment fields.
 * @returns the active transport’s templatable values.
 */
export const mcpTemplateValues = (server: MemberMcp): string[] => server.transport === 'stdio'
  ? [server.command, ...server.args, server.cwd, ...Object.values(parseStringMap(server.env))]
  : [server.url, ...Object.values(parseStringMap(server.headers))]

/**
 * Check whether a saved server already has HTTP authorization.
 * @param headers - JSON headers containing credential references.
 * @returns whether an authorization header is configured.
 */
export const hasMcpAuthorization = (headers: string): boolean =>
  Object.keys(parseStringMap(headers)).some(name => name.toLowerCase() === 'authorization')

/**
 * Replace authorization with a reference or remove it without changing other headers.
 * @param headers - existing JSON headers.
 * @param key - new reference, omitted when removing authorization.
 * @returns JSON headers that never contain the entered key value.
 */
export const changeMcpAuthorization = (headers: string, key?: PendingMcpKey): string => JSON.stringify(Object.fromEntries([
  ...Object.entries(parseStringMap(headers)).filter(([name]) => name.toLowerCase() !== 'authorization'),
  ...key ? [['Authorization', `Bearer \${credential:${key.reference}}`]] : [],
]))
