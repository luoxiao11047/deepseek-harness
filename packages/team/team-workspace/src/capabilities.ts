/** Browser-safe validation of private member resources and credential references. */
import { z } from 'zod'
import { parseDocument } from 'yaml'

/** Maximum aggregate decoded skill bytes belonging to one member. */
export const SKILL_BYTES = 1024 * 1024
/** Maximum aggregate skill files belonging to one member. */
export const SKILL_FILES = 128

/** One private MCP connection; secrets remain unresolved credential templates. */
export interface MemberMcp {
  name: string
  enabled: boolean
  transport: 'stdio' | 'streamable-http'
  command: string
  args: string[]
  env: string
  cwd: string
  url: string
  headers: string
  timeoutMs: number
}

/** Imported skill bundle with relative paths and base64 encoded contents. */
export interface MemberSkill {
  name: string
  description: string
  enabled: boolean
  files: Record<string, string>
}

/** Additional resources visible only to the configured member. */
export interface MemberCapabilities {
  skills: MemberSkill[]
  mcp: MemberMcp[]
}

const resourceName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
const credential = /^(?:Bearer )?\$\{credential:[A-Za-z_][A-Za-z0-9_]*\}$/
const sensitiveKey = /authorization|token|secret|password|passwd|api[-_]?key|private[-_]?key/i

/**
 * Parse a JSON object whose values are strings.
 * @param text - JSON text supplied by the member editor.
 * @returns String entries without coercion.
 */
export const parseStringMap = (text: string): Record<string, string> => {
  let parsed: unknown
  try { parsed = JSON.parse(text || '{}') }
  catch (_error) { throw new Error('MCP environment and headers require a JSON string map') }
  return z.record(z.string(), z.string()).parse(parsed)
}

/**
 * Validate an archive path before decoding or materializing a member file.
 * @param path - ZIP or skill-relative path.
 * @returns Whether the path contains only confined relative segments.
 */
export const isSkillPath = (path: string): boolean =>
  path.length > 0 && path.length <= 4096 && !/[\\:\x00-\x1f]/.test(path) &&
  !path.startsWith('/') && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' &&
    !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))

/**
 * Decode canonical base64 stored in a skill resource.
 * @param text - Base64 text without whitespace.
 * @returns Decoded bytes; malformed input throws.
 */
export const decodeSkillFile = (text: string): Uint8Array => {
  if (text.length > Math.ceil(SKILL_BYTES / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text))
    throw new Error('Invalid or oversized skill file encoding')
  const binary = atob(text)
  if (btoa(binary) !== text) throw new Error('Invalid skill file encoding')
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

/**
 * Read required skill metadata using strict YAML and UTF-8 parsing.
 * @param bytes - Root SKILL.md contents.
 * @returns Validated skill name and description.
 */
export const readSkillHeader = (bytes: Uint8Array): Pick<MemberSkill, 'name' | 'description'> => {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1]
  if (header === undefined) throw new Error('SKILL.md requires YAML frontmatter')
  const document = parseDocument(header, { uniqueKeys: true })
  if (document.errors.length || document.warnings.length) throw new Error('Invalid skill frontmatter')
  const raw: unknown = document.toJS({ maxAliasCount: 0 })
  return z.object({ name: resourceName, description: z.string().trim().min(1).max(16384) }).parse(raw)
}

const mcpSchema = z.strictObject({
  name: resourceName,
  enabled: z.boolean(),
  transport: z.enum(['stdio', 'streamable-http']),
  command: z.string().max(4096),
  args: z.array(z.string().max(16384)).max(128),
  env: z.string().max(65536),
  cwd: z.string().max(4096),
  url: z.string().max(8192),
  headers: z.string().max(65536),
  timeoutMs: z.number().int().min(1).max(600000),
}).superRefine((server, ctx) => {
  try {
    for (const raw of [server.env, server.headers]) {
      for (const [key, value] of Object.entries(parseStringMap(raw))) {
        if (sensitiveKey.test(key) && value && !credential.test(value))
          throw new Error('Sensitive MCP values must use credential references')
      }
    }
    for (const [index, argument] of server.args.entries()) {
      const flag = /^--?([^=]+)(?:=(.*))?$/.exec(argument)
      if (!flag || flag[1] === undefined || !sensitiveKey.test(flag[1])) continue
      const value = flag[2] ?? server.args[index + 1]
      if (!value || !credential.test(value)) throw new Error('Sensitive MCP arguments must use credential references')
    }
    if (server.transport === 'stdio') {
      if (server.enabled && !server.command.trim()) throw new Error('Enabled STDIO MCP requires a command')
    } else if (server.url || server.enabled) {
      const url = new URL(server.url)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('MCP requires an HTTP URL without embedded credentials')
      for (const [key] of url.searchParams) {
        if (sensitiveKey.test(key) || /^(?:key|auth)$/i.test(key)) throw new Error('MCP URL credentials must use header references')
      }
    }
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'Invalid MCP configuration' })
  }
})

const skillSchema = z.strictObject({
  name: resourceName,
  description: z.string().trim().min(1).max(16384),
  enabled: z.boolean(),
  files: z.record(z.string(), z.string()),
})

/** Resource parser shared by profile, Remote, storage and browser editors. */
export const memberCapabilitiesSchema = z.strictObject({
  skills: z.array(skillSchema).max(SKILL_FILES),
  mcp: z.array(mcpSchema).max(128),
}).superRefine((capabilities, ctx) => {
  try {
    for (const rows of [capabilities.skills, capabilities.mcp]) {
      if (new Set(rows.map(row => row.name)).size !== rows.length) throw new Error('Duplicate resource name')
    }
    let total = 0
    let count = 0
    for (const skill of capabilities.skills) {
      const paths = Object.keys(skill.files)
      if (new Set(paths.map(path => path.toLowerCase())).size !== paths.length)
        throw new Error('Duplicate skill file path')
      count += paths.length
      if (count > SKILL_FILES) throw new Error('Member skill file limit exceeded')
      for (const [path, content] of Object.entries(skill.files)) {
        if (!isSkillPath(path)) throw new Error('Unsafe skill file path')
        const bytes = decodeSkillFile(content)
        total += bytes.length
        if (total > SKILL_BYTES) throw new Error('Member skill byte limit exceeded')
      }
      const body = skill.files['SKILL.md']
      if (body === undefined) throw new Error('Skill bundle requires root SKILL.md')
      const header = readSkillHeader(decodeSkillFile(body))
      if (header.name !== skill.name || header.description !== skill.description)
        throw new Error('Skill metadata does not match SKILL.md')
    }
  } catch (error) {
    ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'Invalid skill bundle' })
  }
})

/**
 * Parse untrusted member resource configuration without expanding secrets.
 * @param raw - JSON data from settings, storage or the editor.
 * @returns Validated detached resource definitions.
 */
export const parseCapabilities = (raw: unknown): MemberCapabilities => memberCapabilitiesSchema.parse(raw)

/**
 * Revalidate an edited member's resources before persistence.
 * @param value - Resource definitions to accept.
 * @returns Validated detached resource definitions.
 */
export const validateCapabilities = (value: MemberCapabilities): MemberCapabilities => parseCapabilities(value)
