import './excalidrawAssets'
import { StrictMode, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { parseMeetingLaunchBootstrap } from './meeting/meetingBootstrap'
import { createMeetingBrowserClient } from './meeting/meetingClient'
import { createPageInstanceId, getOrCreateStableWorkspaceId, IndexedDbMeetingIdentityStore } from './meeting/meetingIdentity'
import { createMeetingProfileProvider, IndexedDbMeetingProfileStore } from './meeting/meetingProfile'
import { createMeetingReconnectIntentStore, createMeetingResumeStore } from './meeting/meetingResumeStore'
import { createMeetingAdditionFence } from './meeting/meetingAdditionFence'
import { SharedLibrary } from './shared/SharedLibrary'
import type { GenerationRepository } from './board/generationTypes'

const launchUrl = new URL(window.location.href)
launchUrl.searchParams.delete('board')
const launch = parseMeetingLaunchBootstrap(launchUrl.href)
const pageInstanceId = (() => {
  try { return createPageInstanceId() } catch { return null }
})()
const resumeStore = (() => {
  if (!launch) return undefined
  try { return createMeetingResumeStore(window.sessionStorage) } catch { return undefined }
})()
const reconnectIntentStore = (() => {
  if (!launch) return undefined
  try { return createMeetingReconnectIntentStore(window.localStorage) } catch { return undefined }
})()

export function BrowserApp({ generationRepository, sharedWorkspaceId }: { generationRepository?: GenerationRepository; sharedWorkspaceId?: string } = {}) {
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(sharedWorkspaceId)
  const meetingDependencies = useMemo(() => {
    try {
      const factory = globalThis.indexedDB
      return factory ? {
        identityStore: new IndexedDbMeetingIdentityStore(factory),
        profileProvider: createMeetingProfileProvider({ store: new IndexedDbMeetingProfileStore(factory,
          sharedWorkspaceId ? `discussion-whiteboard-meeting-profile-v1--${sharedWorkspaceId}` : undefined) }),
      } : null
    } catch { return null }
  }, [sharedWorkspaceId])
  useEffect(() => {
    if (!meetingDependencies || sharedWorkspaceId) return
    let active = true
    void getOrCreateStableWorkspaceId(meetingDependencies.identityStore).then((value) => { if (active) setWorkspaceId(value) }, () => undefined)
    return () => { active = false }
  }, [meetingDependencies, sharedWorkspaceId])
  const meetingClientFactory = useMemo(() => launch && workspaceId && meetingDependencies && pageInstanceId && reconnectIntentStore ?
    (generationId: string) => createMeetingBrowserClient({
    bootstrap: { ...launch, workspaceId, pageInstanceId, generationId },
    fetch: window.fetch.bind(window), now: Date.now, profileProvider: meetingDependencies.profileProvider, resumeStore,
    reconnectIntentStore,
    additionFence: navigator.locks ? createMeetingAdditionFence({ workspaceId, storage: window.localStorage, locks: navigator.locks }) : undefined,
  }) : undefined, [meetingDependencies, workspaceId])
  return <App meetingClientFactory={meetingClientFactory} meetingGrantTtlMs={8 * 60 * 60_000}
    meetingWorkspaceId={workspaceId} generationRepository={generationRepository} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SharedLibrary>{(repository, id) => <BrowserApp generationRepository={repository} sharedWorkspaceId={id} />}</SharedLibrary>
  </StrictMode>,
)
