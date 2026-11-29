import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AutomaticCheckpointStatus } from './AutomaticCheckpointStatus'

const base = { firstFailureAt: null, lastAttemptAt: null, errorCode: null }

describe('AutomaticCheckpointStatus', () => {
  it.each(['idle', 'scheduled', 'saving'] as const)('stays visually quiet for %s', status => {
    const { container } = render(<AutomaticCheckpointStatus view={{ ...base, status }} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows bounded pending details without a second status live region', () => {
    render(<AutomaticCheckpointStatus view={{
      status: 'pending', firstFailureAt: '2026-09-09T00:01:00.000Z',
      lastAttemptAt: '2026-09-09T00:02:00.000Z', errorCode: 'sidecar-offline',
    }} />)
    expect(screen.getByText('節點待補')).toBeInTheDocument()
    expect(screen.getByText('sidecar-offline')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('promotes a long pending cycle to a warning', () => {
    render(<AutomaticCheckpointStatus view={{ ...base, status: 'warning', errorCode: 'storage-full' }} />)
    expect(screen.getByRole('alert')).toHaveTextContent('自動節點已等待超過 15 分鐘')
  })
})
