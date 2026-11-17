/** Translate the HTTP editor's write-only key into an MCP credential reference. */
import { parseStringMap } from '../capabilities.ts'

/** A key staged in the editor until its enclosing configuration is saved. */
export interface PendingMcpKey {
  reference: string
  value: string
}

const isAuthorization = (name: string) => name.toLowerCase() === 'authorization'

/**
 * Read the configured authorization header without displaying its value.
 * @param headers - Serialized MCP headers.
 * @returns The configured value, if present.
 */
export const mcpAuthorization = (headers: string) =>
  Object.entries(parseStringMap(headers)).find(([name]) => isAuthorization(name))?.[1]

/**
 * Format a Bearer header whose secret is resolved by the MCP client on the host.
 * @param reference - Credential name.
 * @returns The unsubstituted header value.
 */
export const mcpBearerHeader = (reference: string) => `Bearer \${credential:${reference}}`

/**
 * Replace or remove authorization while retaining other configured headers.
 * @param headers - Serialized MCP headers.
 * @param key - New key, or undefined to remove authorization.
 * @returns Serialized headers containing only the credential reference for the new key.
 */
export const changeMcpAuthorization = (headers: string, key: PendingMcpKey | undefined) => JSON.stringify(Object.fromEntries([
  ...Object.entries(parseStringMap(headers)).filter(([name]) => !isAuthorization(name)),
  ...key ? [['Authorization', mcpBearerHeader(key.reference)]] : [],
]))
