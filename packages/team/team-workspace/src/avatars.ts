/** Profile-owned avatar admission and authorized reads of accepted organization images. */
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { admitEncodedImages, type AttachmentStore } from '@deepseek-ai/dsh-attachment'
import type { AttachmentId, EncodedImageAttachment, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment/types'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-settings'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { avatarImageRef } from './schemas.ts'
import type { TeamProfileSettings } from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'team-workspace/avatar-read-only': Record<never, never>
    'team-workspace/avatar-unavailable': Record<never, never>
    'team-workspace/avatar-not-found': Record<never, never>
    'team-workspace/invalid-avatar': { readonly reason: string }
  }
}

const admission = defineDomain({
  name: 'team_avatars', version: 1, layout: 'per-record',
  tables: { images: domainTable<string, ImageAttachmentRef>(avatarImageRef) },
})
const encodedImage = z.object({ mediaType: z.string(), data: z.string() })

/** Profile and Session fields that may name a company avatar. */
type AvatarRoster = Pick<TeamProfileSettings, 'manager' | 'members'>

type AvatarImage = { readonly data: Uint8Array }

/** Avatar admission and read operations owned by the team workspace plugin. */
export interface AvatarAccess {
  /** Check that each proposed avatar was admitted in this profile or already accepted in the supplied Session. */
  validate(roster: AvatarRoster, accepted?: AvatarRoster): void
  /** Admit one encoded image while profile settings are writable. */
  upload(request: EncodedImageAttachment, signal: AbortSignal): Promise<ImageAttachmentRef>
  /** Read an avatar cited by the current profile roster. */
  readProfile(roster: AvatarRoster, id: AttachmentId, signal: AbortSignal): Promise<AvatarImage>
  /** Read an avatar cited by the authorized root Session, including superseded rosters. */
  readSession(sessionId: SessionId, id: AttachmentId, signal: AbortSignal): Promise<AvatarImage>
}

/** Iterate the avatar positions from one roster snapshot. */
function* avatarRefs(roster: AvatarRoster): Iterable<ImageAttachmentRef> {
  if (roster.manager?.avatar !== undefined) yield roster.manager.avatar
  for (const member of roster.members) {
    if (member.avatar !== undefined) yield member.avatar
  }
}

/** Get the exact ref named by an accepted roster. */
function findAvatar(roster: AvatarRoster, id: AttachmentId): ImageAttachmentRef | undefined {
  for (const ref of avatarRefs(roster)) {
    if (ref.attachmentId === id) return ref
  }
}

/** Read a cited immutable ref after its profile or Session association has been resolved. */
async function readAvatar(store: AttachmentStore, ref: ImageAttachmentRef, signal: AbortSignal): Promise<AvatarImage> {
  try {
    const { data } = await store.readImage(ref, signal)
    return { data }
  } catch (error) {
    signal.throwIfAborted()
    throw new RemoteError('team-workspace/avatar-unavailable', 'The stored avatar could not be read.', {}, { cause: error })
  }
}

/** Report an absent association without disclosing whether the object exists. */
function avatarNotFound(): never {
  throw new RemoteError('team-workspace/avatar-not-found', 'No avatar with this reference is available here.', {})
}

/** The JSON provider's per-record keys cannot contain the digest prefix separator. */
function admissionKey(id: AttachmentId): string {
  return id.replace(':', '_')
}

/**
 * Open the profile's image admissions before the workspace accepts settings changes.
 * @param ctx - The workspace context owning storage, attachments and Session reads.
 * @returns The profile avatar operations with teardown registered in the workspace scope.
 */
export async function createAvatarAccess(ctx: Context): Promise<AvatarAccess> {
  const lifetime = new AbortController()
  const pending = new Set<Promise<unknown>>()
  let domain: Domain<typeof admission> | undefined
  await ctx.effect(async () => {
    const opened = await ctx.storageDomain.open(admission)
    domain = opened
    return async () => {
      lifetime.abort()
      await Promise.allSettled(pending)
      await opened.close()
    }
  })
  lifetime.signal.throwIfAborted()
  if (domain === undefined) {
    throw new RemoteError('team-workspace/avatar-unavailable', 'Profile avatar storage could not open.', {})
  }
  const images = domain.table('images')
  const run = <T>(signal: AbortSignal, action: (active: AbortSignal) => Promise<T>): Promise<T> => {
    const active = AbortSignal.any([signal, lifetime.signal])
    const work = Promise.resolve().then(() => {
      active.throwIfAborted()
      return action(active)
    })
    pending.add(work)
    void work.then(() => { pending.delete(work) }, () => { pending.delete(work) })
    return work
  }
  const store = (): AttachmentStore => {
    const attachments = ctx.get('attachments')
    if (attachments === undefined) {
      throw new RemoteError('team-workspace/avatar-unavailable', 'Avatar image storage is unavailable.', {})
    }
    return attachments
  }
  return {
    validate(roster, accepted) {
      for (const ref of avatarRefs(roster)) {
        if (isDeepStrictEqual(ref, images.get(admissionKey(ref.attachmentId)))) continue
        if (accepted !== undefined && isDeepStrictEqual(ref, findAvatar(accepted, ref.attachmentId))) continue
        throw new RemoteError('team-workspace/invalid-avatar', 'Avatar reference was not admitted by this profile.',
          { reason: 'REFERENCE_NOT_ADMITTED' })
      }
    },
    upload(request, signal) {
      return run(signal, async (active) => {
        if (ctx.get('settings')?.writable !== true) {
          throw new RemoteError('team-workspace/avatar-read-only', 'Profile avatar settings are read-only.', {})
        }
        const parsed = encodedImage.safeParse(request)
        if (!parsed.success) {
          throw new RemoteError('gateway/bad-request', 'Expected an encoded avatar image.', {})
        }
        const attachments = store()
        const limits = attachments.imageLimits
        const mediaType = limits.mediaTypes.find(type => type === parsed.data.mediaType)
        if (mediaType === undefined) {
          throw new RemoteError('team-workspace/invalid-avatar', 'This image format is unavailable for avatars.',
            { reason: 'UNSUPPORTED_IMAGE_TYPE' })
        }
        const data = parsed.data.data
        const maximum = Math.min(limits.maxImageBytes, limits.maxMessageImageBytes)
        if (data.length > 4 * Math.ceil(maximum / 3)) {
          throw new RemoteError('team-workspace/invalid-avatar', 'This image exceeds the avatar upload byte limit.',
            { reason: 'IMAGE_TOO_LARGE' })
        }
        let refs: readonly ImageAttachmentRef[]
        try {
          refs = await admitEncodedImages(attachments, [{ mediaType, data }])
        } catch (error) {
          active.throwIfAborted()
          if (attachments.isAttachmentError(error)) {
            throw new RemoteError('team-workspace/invalid-avatar', error.message, { reason: error.code })
          }
          throw new RemoteError('team-workspace/avatar-unavailable', 'The avatar could not be stored.', {}, { cause: error })
        }
        active.throwIfAborted()
        const [image] = refs
        if (image === undefined) {
          throw new RemoteError('team-workspace/avatar-unavailable', 'Image storage did not return an avatar.', {})
        }
        const { attachmentId, mediaType: verifiedType, bytes, width, height } = image
        const ref = { attachmentId, mediaType: verifiedType, bytes, width, height }
        const key = admissionKey(attachmentId)
        try {
          if (!isDeepStrictEqual(images.get(key), ref)) await images.put(key, ref)
        } catch (error) {
          active.throwIfAborted()
          throw new RemoteError('team-workspace/avatar-unavailable', 'The profile could not save the avatar reference.', {}, { cause: error })
        }
        active.throwIfAborted()
        return { ...ref }
      })
    },
    readProfile(roster, id, signal) {
      return run(signal, async (active) => {
        const ref = findAvatar(roster, id)
        if (ref === undefined || !isDeepStrictEqual(ref, images.get(admissionKey(id)))) avatarNotFound()
        return readAvatar(store(), ref, active)
      })
    },
    readSession(sessionId, id, signal) {
      return run(signal, async (active) => {
        using observation = await ctx.sessionQuery.observeSession(sessionId, { signal: active, projectionMode: 'none' })
          .catch((error: unknown) => {
            active.throwIfAborted()
            if (error instanceof SessionQueryError && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') avatarNotFound()
            throw new RemoteError('team-workspace/avatar-unavailable', 'The recorded avatar could not be looked up.', {}, { cause: error })
          })
        if (observation.header.origin === 'subagent') avatarNotFound()
        const events = observation.events
        for (let i = events.length - 1; i >= 0; i--) {
          const event = events[i]
          if (event?.type !== 'workspace-team/management') continue
          const ref = findAvatar(event.data, id)
          if (ref !== undefined) return await readAvatar(store(), ref, active)
        }
        return avatarNotFound()
      })
    },
  }
}
