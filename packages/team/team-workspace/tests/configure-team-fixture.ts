/** Configure the two analysts before a recorded root Session's first model step. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TeamMemberId } from '../src/types.ts'
import type {} from '../src/index.ts'

/** Session creation and declarative team configuration dependencies. */
export const inject = ['teamWorkspace']

/**
 * Configure new roots with distinct analysts using the fixture's selected model.
 * @param ctx - Assembled application with role-team support.
 */
export const apply = (ctx: Context): void => {
  ctx.on('agent/created', async ({ agent, source, signal }) => {
    if (source !== 'startup' || agent.session.header.origin === 'subagent') return
    const model = agent.model.current()
    if (!model) throw new Error('The role-team fixture needs an initial model selection')
    const members = [
      {
        id: brandString<TeamMemberId>('researcher'),
        name: 'Researcher',
        role: 'Analyst',
        instructions: 'Gather requirements and identify open questions.',
        model,
      },
      {
        id: brandString<TeamMemberId>('reviewer'),
        name: 'Reviewer',
        role: 'Analyst',
        instructions: 'Review the proposed requirements for omissions.',
        model,
      },
    ]
    await ctx.teamWorkspace.configure(agent, { expectedRevision: 0, enabled: true, members }, signal)
  })
}
