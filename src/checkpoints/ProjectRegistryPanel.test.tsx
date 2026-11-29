import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProjectRegistryPanel } from './ProjectRegistryPanel'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const stamp = '2026-09-13T00:00:00.000Z'

function empty() {
  return { revision: 0, projects: [], totals: { knownPhysicalBytes: 0,
    knownCheckpointCount: 0, knownMilestoneCount: 0, incompleteProjectIds: [],
    complete: true, globalMilestoneNotice: false } } as const
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ProjectRegistryPanel', () => {
  it('renders labels as inert text and distinguishes fresh from stale last-known values', async () => {
    const client = { getProjectId: vi.fn(() => A), registerCurrentProject: vi.fn(),
      cleanupPreview: vi.fn(), purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
      registeredOverview: vi.fn(async () => ({ revision: 2, projects: [
        { projectId: A, displayLabel: '<Alpha>', physicalBytes: 20, checkpointCount: 4,
          milestoneCount: 2, measuredAt: stamp, fresh: true, errorCode: null },
        { projectId: B, displayLabel: 'Beta', physicalBytes: 5, checkpointCount: 1,
          milestoneCount: 1, measuredAt: stamp, fresh: false, errorCode: 'project-offline' as const },
        { projectId: '33333333-3333-4333-8333-333333333333', displayLabel: 'Unknown',
          physicalBytes: null, checkpointCount: null, milestoneCount: null, measuredAt: null,
          fresh: false, errorCode: 'project-offline' as const },
      ], totals: { knownPhysicalBytes: 25, knownCheckpointCount: 5,
        knownMilestoneCount: 3, incompleteProjectIds: [B, '33333333-3333-4333-8333-333333333333'], complete: false,
        globalMilestoneNotice: false } })) }
    render(<ProjectRegistryPanel client={client} />)
    expect(await screen.findByText('<Alpha>')).toBeInTheDocument()
    expect(document.querySelector('alpha')).toBeNull()
    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(screen.getByText('過時 · project-offline')).toBeInTheDocument()
    expect(screen.getByText('未知 · project-offline')).toBeInTheDocument()
    expect(screen.getByText(/已知小計/)).toHaveTextContent('25 B')
    expect(document.body.textContent).not.toMatch(/[A-Z]:\\/)
  })

  it('registers the current project with revision and label, then refreshes the overview', async () => {
    const client = { getProjectId: vi.fn(() => A),
      cleanupPreview: vi.fn(), purgeAutomatic: vi.fn(), purgeMilestones: vi.fn(),
      registerCurrentProject: vi.fn(async () => ({ revision: 1, projectId: A, displayLabel: '研究白板' })),
      registeredOverview: vi.fn()
        .mockResolvedValueOnce(empty())
        .mockResolvedValueOnce({ revision: 1, projects: [{ projectId: A,
          displayLabel: '研究白板', physicalBytes: 0, checkpointCount: 0,
          milestoneCount: 0, measuredAt: stamp, fresh: true, errorCode: null }],
        totals: { ...empty().totals } }),
    }
    render(<ProjectRegistryPanel client={client} />)
    expect(await screen.findByText('尚未登錄專案')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('專案顯示名稱'), { target: { value: '研究白板' } })
    fireEvent.click(screen.getByRole('button', { name: '將目前專案加入總覽' }))
    await waitFor(() => expect(client.registerCurrentProject).toHaveBeenCalledWith(0, '研究白板'))
    expect(await screen.findByText('研究白板')).toBeInTheDocument()
    expect(client.registeredOverview).toHaveBeenCalledTimes(2)
  })
})
