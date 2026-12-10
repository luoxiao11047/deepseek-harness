/** Optional company drafts; only explicitly selected content becomes saved settings. */
import type { ModelProviderGroup, ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {
  TeamDepartmentConfig, TeamDepartmentId, TeamEmployeeConfig, TeamMemberId, TeamProfileSettings, TeamWorkflowTemplate,
} from '@deepseek-ai/dsh-team-workspace/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { BPMN_MODEL, createWorkflowXml } from './bpmn-diagram.ts'
import { exampleStructure } from './locales/examples.ts'
import type { NS } from './locales.ts'

/** Editable employee preset without inherited private resources or a default model. */
export interface CompanyExampleEmployee {
  key: string
  name: string
  role: string
  description: string
  instructions: string
  selected: boolean
  model: ModelSelection | null
}

/** Department draft whose lead must be a selected employee in this department. */
export interface CompanyExampleDepartment {
  key: string
  name: string
  responsibilities: string
  selected: boolean
  leaderKey: string
  employees: CompanyExampleEmployee[]
}

/** Editable work activity with a department reference local to its case draft. */
export interface CompanyExampleNode {
  key: string
  name: string
  departmentKey: string
  responsibilities: string
  deliverables: string[]
  completionCriteria: string
  reviewRequired: boolean
}

/** Sequential business workflow prepared for the existing BPMN template validator. */
export interface CompanyExampleWorkflow {
  key: string
  name: string
  selected: boolean
  nodes: CompanyExampleNode[]
}

/** Independent case draft; opening or editing it does not modify company settings. */
export interface CompanyExampleDraft {
  id: string
  category: 'industry' | 'function'
  title: string
  summary: string
  input: string
  resources: string
  departments: CompanyExampleDepartment[]
  workflows: CompanyExampleWorkflow[]
}

/** Import refusals localized by the case editor; names identify the affected item. */
export interface CompanyExampleProblem {
  code: 'fields' | 'department' | 'leader' | 'workflow' | 'reference' | 'model' | 'name' | 'limit'
  name?: string
}

/** Successful imports append these new objects to the existing settings. */
export type CompanyExampleBuildResult = {
  ok: true
  settings: TeamProfileSettings
  added: { departments: TeamDepartmentConfig[]; members: TeamEmployeeConfig[]; templates: TeamWorkflowTemplate[] }
} | { ok: false; problems: CompanyExampleProblem[] }

/**
 * Create isolated, localized case drafts with every model left for the user to choose.
 * @param t - company dictionary translator for the current locale.
 * @returns all supported scenes, each with a quick task and a complete workflow.
 */
export const getCompanyExamples = (t: PropsLocale<typeof NS>['t']): CompanyExampleDraft[] =>
  exampleStructure.map(({ id, category, departments: departmentCopy, quick, stages, ...copy }) => {
    const title = t(copy.title)
    const input = t(copy.input)
    const departments = departmentCopy.map((departmentText, department): CompanyExampleDepartment => {
      const key = `${id}-department-${department}`
      const responsibilities = t(departmentText.responsibilities)
      return {
        key, name: t(departmentText.name), responsibilities, selected: true,
        leaderKey: `${key}-employee-0`,
        employees: departmentText.employees.map((employeeText, employee) => {
          const role = t(employeeText.name)
          const duties = employeeText.duties.map(duty => t(duty)).join('; ')
          return {
            key: `${key}-employee-${employee}`, name: role, role, description: duties,
            instructions: t('examples.instructions', { role, responsibilities: duties, input }), selected: true, model: null,
          }
        }),
      }
    })
    const makeNode = (key: string, name: string, output: string, department: number, reviewRequired: boolean): CompanyExampleNode => ({
      key, name, departmentKey: `${id}-department-${department}`, responsibilities: name, deliverables: [output],
      completionCriteria: t(reviewRequired ? 'examples.reviewCompletion' : 'examples.completion', { deliverables: output }),
      reviewRequired,
    })
    return {
      id, category, title, summary: t(copy.summary), input, resources: t(copy.resources), departments,
      workflows: [
        {
          key: `${id}-quick`, name: `${title} · ${t('examples.quick')}`, selected: true,
          nodes: [makeNode(`${id}-quick-task`, t(quick.name), t(quick.output), quick.department, true)],
        },
        {
          key: `${id}-complete`, name: `${title} · ${t('examples.complete')}`, selected: true,
          nodes: stages.map(({ name, output, department, review }, index) => makeNode(`${id}-stage-${index}`,
            t(name), t(output), department, review)),
        },
      ],
    }
  })

/**
 * Serialize a draft workflow using the editor's standard BPMN documentation fields.
 * @param workflow - sequential work activities to display or import.
 * @param departmentIds - draft department keys mapped to the intended department IDs.
 * @returns BPMN XML; callers validate selected references before saving it.
 */
export const createCompanyExampleWorkflow = (
  workflow: CompanyExampleWorkflow, departmentIds: ReadonlyMap<string, TeamDepartmentId>,
): string => {
  const doc = new DOMParser().parseFromString(createWorkflowXml(workflow.nodes.map(node => node.name.trim())), 'application/xml')
  workflow.nodes.forEach((node, index) => {
    const task = doc.getElementsByTagNameNS(BPMN_MODEL, 'task').item(index) as Element
    const documentation = task.getElementsByTagNameNS(BPMN_MODEL, 'documentation').item(0) as Element
    documentation.textContent = JSON.stringify({
      departmentId: departmentIds.get(node.departmentKey), responsibilities: node.responsibilities.trim(),
      deliverables: node.deliverables.map(value => value.trim()), completionCriteria: node.completionCriteria.trim(),
      reviewRequired: node.reviewRequired, writeScopes: [],
    })
  })
  return new XMLSerializer().serializeToString(doc)
}

/**
 * Validate selected drafts and append independent objects without changing existing settings.
 * @param draft - user-edited selections, fields, and model choices.
 * @param settings - latest company settings to preserve and check for name conflicts.
 * @param groups - current catalog; every new employee needs an exact available route.
 * @returns all validation problems, or new settings and the objects that will be added.
 */
export const buildCompanyExample = (
  draft: CompanyExampleDraft, settings: TeamProfileSettings, groups: readonly ModelProviderGroup[],
): CompanyExampleBuildResult => {
  const problems: CompanyExampleProblem[] = []
  const departments = draft.departments.filter(row => row.selected)
  const members = departments.flatMap(department => department.employees.filter(employee => employee.selected))
  const workflows = draft.workflows.filter(row => row.selected)
  const departmentKeys = new Set(departments.map(row => row.key))
  const validText = (value: string, max: number): boolean => value.trim().length > 0 && value.trim().length <= max
  const fields = (name: string, valid: boolean) => { if (!valid) problems.push({ code: 'fields', name }) }
  const checkNames = (previous: readonly { name: string }[], added: readonly { name: string }[]) => {
    const names = new Set(previous.map(row => row.name.trim()))
    for (const row of added) {
      const name = row.name.trim()
      if (names.has(name)) problems.push({ code: 'name', name })
      names.add(name)
    }
  }
  if (departments.length === 0) problems.push({ code: 'department' })
  if (workflows.length === 0) problems.push({ code: 'workflow' })
  if (settings.members.length + members.length > 128 || (settings.templates?.length ?? 0) + workflows.length > 64) {
    problems.push({ code: 'limit' })
  }
  checkNames(settings.departments ?? [], departments)
  checkNames(settings.members, members)
  checkNames(settings.templates ?? [], workflows)
  if (departmentKeys.size !== departments.length || new Set(members.map(row => row.key)).size !== members.length ||
    new Set(workflows.map(row => row.key)).size !== workflows.length) problems.push({ code: 'reference' })
  for (const department of departments) {
    fields(department.name, validText(department.name, 200) && validText(department.responsibilities, 16384))
    if (!department.employees.some(row => row.selected && row.key === department.leaderKey)) {
      problems.push({ code: 'leader', name: department.name })
    }
  }
  for (const member of members) {
    fields(member.name, validText(member.name, 200) && validText(member.role, 200) &&
      validText(member.instructions, 16384) && member.description.length <= 16384)
    const choice = member.model
    const model = choice === null ? undefined : groups.find(group => group.id === choice.provider)
      ?.models.find(row => row.id === choice.model)
    const window = choice?.contextBudget?.contextWindow
    const context = model?.context
    const validBudget = window === undefined || (Number.isSafeInteger(window) && window > 0 && context !== undefined &&
      context.defaultMaxTokens !== undefined && window <= context.contextWindow && window > context.defaultMaxTokens)
    if (!choice || !model || !validBudget || (choice.reasoningEffort !== undefined &&
      !model.reasoning?.efforts.some(effort => effort.id === choice.reasoningEffort))) {
      problems.push({ code: 'model', name: member.name })
    }
  }
  for (const workflow of workflows) {
    fields(workflow.name, validText(workflow.name, 200))
    if (workflow.nodes.length === 0 || workflow.nodes.length > 126 || workflow.nodes.at(-1)?.reviewRequired !== true) {
      problems.push({ code: 'workflow', name: workflow.name })
    }
    for (const node of workflow.nodes) {
      if (!departmentKeys.has(node.departmentKey)) problems.push({ code: 'reference', name: node.name })
      fields(node.name, validText(node.name, 200) && validText(node.responsibilities, 16384) &&
        validText(node.completionCriteria, 16384) && node.deliverables.length > 0 && node.deliverables.length <= 64 &&
        node.deliverables.every(value => validText(value, 2000)))
    }
  }
  if (problems.length > 0) return { ok: false, problems }
  const departmentIds = new Map(departments.map(row => [row.key, randomUUID() as TeamDepartmentId]))
  const memberIds = new Map(members.map(row => [row.key, randomUUID() as TeamMemberId]))
  const addedMembers: TeamEmployeeConfig[] = departments.flatMap(department => department.employees.flatMap((employee) => {
    if (!employee.selected || employee.model === null) return []
    const { provider, model, reasoningEffort, contextBudget } = employee.model
    return [{
      id: memberIds.get(employee.key) as TeamMemberId, name: employee.name.trim(), role: employee.role.trim(),
      description: employee.description.trim(), instructions: employee.instructions.trim(), enabled: true,
      model: {
        provider, model,
        ...(reasoningEffort === undefined ? {} : {
          reasoningEffort: reasoningEffort as NonNullable<TeamEmployeeConfig['model']['reasoningEffort']>,
        }),
        ...(contextBudget === undefined ? {} : { contextBudget: { ...contextBudget } }),
      }, departmentId: departmentIds.get(department.key) as TeamDepartmentId,
    }]
  }))
  const addedDepartments: TeamDepartmentConfig[] = departments.map(row => ({
    id: departmentIds.get(row.key) as TeamDepartmentId, name: row.name.trim(), responsibilities: row.responsibilities.trim(),
    leaderMemberId: memberIds.get(row.leaderKey) as TeamMemberId,
  }))
  const templates = workflows.map(row => ({
    id: randomUUID(), version: 1, name: row.name.trim(), xml: createCompanyExampleWorkflow(row, departmentIds),
  }))
  const oversized = templates.filter(row => row.xml.length > 524288)
  if (oversized.length > 0) return { ok: false, problems: oversized.map(row => ({ code: 'fields', name: row.name })) }
  return {
    ok: true, added: { departments: addedDepartments, members: addedMembers, templates },
    settings: {
      ...settings, departments: [...settings.departments ?? [], ...addedDepartments],
      members: [...settings.members, ...addedMembers], templates: [...settings.templates ?? [], ...templates],
    },
  }
}
