/** Browser-safe bounded ZIP import for member skill bundles. */
import { unzipSync } from 'fflate/browser'
import { isSkillPath, readSkillHeader, SKILL_BYTES, SKILL_FILES, validateCapabilities } from './capabilities.ts'
import type { MemberSkill } from './capabilities.ts'

/**
 * Import one ZIP containing a single skill directory or root SKILL.md.
 * @param filename - Uploaded filename ending in .zip.
 * @param bytes - Compressed archive, limited to one MiB.
 * @returns Validated skill with base64 relative files.
 */
export const importSkill = (filename: string, bytes: Uint8Array): MemberSkill => {
  if (!/\.zip$/i.test(filename) || bytes.length > SKILL_BYTES) throw new Error('Select a ZIP no larger than one MiB')
  let total = 0
  let count = 0
  const seen = new Set<string>()
  const files = unzipSync(bytes, { filter: (entry) => {
    if (entry.name.endsWith('/')) {
      if (!isSkillPath(entry.name.slice(0, -1))) throw new Error('Unsafe ZIP directory path')
      return false
    }
    if (!isSkillPath(entry.name) || seen.has(entry.name.toLowerCase())) throw new Error('Unsafe or duplicate ZIP file path')
    seen.add(entry.name.toLowerCase())
    total += entry.originalSize
    count++
    if (total > SKILL_BYTES || count > SKILL_FILES) throw new Error('Skill ZIP exceeds member limits')
    return true
  } })
  const roots = Object.keys(files).filter(path => path === 'SKILL.md' || path.endsWith('/SKILL.md'))
  const root = roots[0]
  if (roots.length !== 1 || root === undefined) throw new Error('ZIP requires exactly one SKILL.md')
  const prefix = root.slice(0, -'SKILL.md'.length)
  const contents = files[root]
  if (contents === undefined) throw new Error('ZIP requires root SKILL.md contents')
  const header = readSkillHeader(contents)
  const encoded: Record<string, string> = {}
  for (const [path, contents] of Object.entries(files)) {
    if (!path.startsWith(prefix)) throw new Error('ZIP contains files outside its skill directory')
    const relative = path.slice(prefix.length)
    if (!isSkillPath(relative)) throw new Error('Unsafe skill file path')
    let binary = ''
    for (const byte of contents) binary += String.fromCharCode(byte)
    Object.defineProperty(encoded, relative, { value: btoa(binary), enumerable: true })
  }
  const skill = { ...header, enabled: true, files: encoded }
  validateCapabilities({ mcp: [], skills: [skill] })
  return skill
}
