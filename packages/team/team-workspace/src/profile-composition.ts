/** Resolves shared guidance and private resources for a team Session. */
import type { MemberCapabilities } from './capabilities.ts'
import { companyProfileSettings, profileSettings } from './schemas.ts'
import type { TeamCompanyProfileSettings, TeamDepartmentProfile, TeamProfileSettings } from './types.ts'

/**
 * Omit empty optional directory metadata when adopting global defaults.
 * @param input - Saved profile inputs, including default empty settings fields.
 * @returns Author inputs with the same empty-field semantics as automatic startup.
 */
export const normalizeTeamProfileDefaults = (input: TeamCompanyProfileSettings): TeamCompanyProfileSettings => {
  const { manager, departments, templates, ...settings } = input
  return {
    ...settings,
    ...(manager && Object.keys(manager).length > 0 ? { manager } : {}),
    ...(departments?.length ? { departments } : {}),
    ...(templates?.length ? { templates } : {}),
  }
}

const joinGuidance = (...sections: (string | undefined)[]): string =>
  sections.filter(section => section !== undefined).join('\n\n')

const labelGuidance = (label: string, value: string | undefined): string | undefined => {
  if (!value) return undefined
  return `${label}:\n${value}`
}

const overlayResources = <T extends { name: string }>(department: T[], personal: T[]): T[] => {
  const effective = new Map(department.map(row => [row.name, row]))
  // A disabled personal entry also replaces its department entry.
  for (const row of personal) effective.set(row.name, row)
  return [...effective.values()]
}

/**
 * Compose one employee’s resources by kind and name, including personal overrides that are disabled.
 * @param department - department resources available for inheritance.
 * @param personal - employee additions and overrides, when configured.
 * @returns Effective resource entries. Validate their combined limits before use.
 */
export const resolveTeamMemberCapabilities = (
  department: MemberCapabilities, personal: MemberCapabilities | undefined,
): MemberCapabilities => ({
  skills: overlayResources(department.skills, personal?.skills ?? []),
  mcp: overlayResources(department.mcp, personal?.mcp ?? []),
})

/**
 * Resolve global profile inputs into a detached, validated Session profile.
 * @param input - Company, department and personal configuration.
 * @returns Effective manager and employee guidance, department responsibilities and private resources.
 * @throws If references or resources are invalid, or effective guidance or resources exceed Session limits.
 */
export const resolveTeamProfile = (input: TeamCompanyProfileSettings): TeamProfileSettings => {
  const { company, departmentProfiles, ...settings } = companyProfileSettings.parse(input)
  if (!company && !departmentProfiles?.length) return settings

  const profiles = new Map(departmentProfiles?.map(profile => [profile.departmentId, profile]))
  const companyKnowledge = labelGuidance('Company knowledge', company?.knowledge)
  const managerInstructions = joinGuidance(company?.instructions, companyKnowledge, settings.manager?.instructions)
  if (managerInstructions) settings.manager = { ...settings.manager, instructions: managerInstructions }

  if (settings.departments) settings.departments = settings.departments.map((department) => {
    const profile = profiles.get(department.id)
    if (!profile) return department
    const workflows = profile.workflows?.map(({ templateId, version }) => `- ${JSON.stringify(templateId)} (version ${version})`).join('\n')
    return { ...department, responsibilities: joinGuidance(
      department.responsibilities,
      labelGuidance('Department acceptance criteria', profile.acceptanceCriteria),
      labelGuidance('Department workflows', workflows),
    ) }
  })

  settings.members = settings.members.map((member) => {
    let profile: TeamDepartmentProfile | undefined
    if (member.departmentId !== undefined) profile = profiles.get(member.departmentId)
    return {
      ...member,
      instructions: joinGuidance(company?.instructions, companyKnowledge, profile?.instructions,
        labelGuidance('Department knowledge', profile?.knowledge), member.instructions),
      ...(profile?.capabilities && { capabilities: resolveTeamMemberCapabilities(profile.capabilities, member.capabilities) }),
    }
  })
  return profileSettings.parse(settings)
}
