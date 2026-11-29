import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryAttachmentRepository } from '../attachments/attachmentRepository'
import { createAttachmentMetadata, createSourceCard } from '../attachments/attachmentTypes'
import { BOARD_STORAGE_KEY, saveBoard } from '../board/boardPersistence'
import type { BoardState } from '../board/boardStore'
import { MemoryWorkspaceRepository } from '../board/workspaceRepository'
import { DevelopmentDiagnosticsPanel } from './DevelopmentDiagnosticsPanel'
import { DevelopmentFaultController } from './developmentDiagnostics'

afterEach(cleanup)

function fixtureBoard(fileName = 'fixture.bin'): BoardState {
  const metadata = createAttachmentMetadata({
    id: 'attachment-1',
    fileName,
    mimeType: 'application/octet-stream',
    size: 4,
    sha256: '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
    importedAt: '2026-08-12T13:00:00.000Z',
    writtenAt: '2026-08-12T13:00:01.000Z',
  })
  return {
    elements: [],
    attachments: [metadata],
    sourceCards: [createSourceCard('source-1', metadata.id, { x: 0, y: 0 })],
    selections: [],
    checkpoints: [],
  }
}

describe('DevelopmentDiagnosticsPanel', () => {
  it('shows only safe attachment, persistence, and download summaries', async () => {
    const board = fixtureBoard()
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const faults = new DevelopmentFaultController()
    saveBoard(storage, board)
    await repository.put('attachment-1', new Blob([new Uint8Array([1, 2, 3, 4])], {
      type: 'application/octet-stream',
    }))
    render(
      <DevelopmentDiagnosticsPanel
        storage={storage}
        repository={repository}
        workspaceRepository={new MemoryWorkspaceRepository()}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '檢查附件 fixture.bin' }))
    expect(await screen.findByLabelText('附件診斷結果')).toHaveTextContent('"integrityMatch": true')
    expect(screen.getByLabelText('附件診斷結果')).toHaveTextContent(
      '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a',
    )

    fireEvent.click(screen.getByRole('button', { name: '檢查 persistence 摘要' }))
    expect(screen.getByLabelText('Persistence 診斷結果')).toHaveTextContent('"metadataOnly": true')
    expect(screen.getByLabelText('Persistence 診斷結果')).not.toHaveTextContent('fixture.bin')

    fireEvent.click(screen.getByRole('button', { name: '驗證下載 fixture.bin' }))
    expect(await screen.findByLabelText('下載診斷結果')).toHaveTextContent('"integrityMatch": true')
  })

  it('toggles non-destructive missing-binary simulation', () => {
    const board = fixtureBoard('C:\\Users\\TestUser\\secret\\fi\u202Ele\u0000.bin')
    const metadata = board.attachments[0]!
    const storage = new Map<string, string>([[BOARD_STORAGE_KEY, 'serialized-content']])
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const faults = new DevelopmentFaultController()
    const onSetMissingBinarySimulation = vi.fn()
    const { container, rerender } = render(
      <DevelopmentDiagnosticsPanel
        storage={storage}
        repository={repository}
        workspaceRepository={workspaceRepository}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={onSetMissingBinarySimulation}
      />,
    )

    expect(screen.getByText('simulatedMissing=false')).toBeVisible()
    const simulateButton = screen.getByRole('button', {
      name: '模擬附件遺失 file.bin',
    })
    expect(simulateButton).not.toHaveAccessibleName(/Users|TestUser|secret|\\|file:\/\//i)
    expect(screen.getByRole('button', { name: '檢查附件 file.bin' }))
      .toHaveAccessibleName('檢查附件 file.bin')
    expect(screen.getByRole('button', { name: '驗證下載 file.bin' }))
      .toHaveAccessibleName('驗證下載 file.bin')
    expect(simulateButton).toHaveAttribute('aria-pressed', 'false')
    const fileName = simulateButton.querySelector('bdi')
    expect(fileName).toHaveAttribute('dir', 'auto')
    expect(fileName).toHaveTextContent('file.bin')
    fireEvent.click(simulateButton)
    expect(onSetMissingBinarySimulation).toHaveBeenNthCalledWith(1, 'attachment-1', true)

    rerender(
      <DevelopmentDiagnosticsPanel
        storage={storage}
        repository={repository}
        workspaceRepository={workspaceRepository}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>(['attachment-1'])}
        onSetMissingBinarySimulation={onSetMissingBinarySimulation}
      />,
    )

    expect(screen.getByText('simulatedMissing=true')).toBeVisible()
    const cancelButton = screen.getByRole('button', {
      name: '取消附件遺失模擬 file.bin',
    })
    expect(cancelButton).not.toHaveAccessibleName(/Users|TestUser|secret|\\|file:\/\//i)
    expect(cancelButton).toHaveAttribute('aria-pressed', 'true')
    expect(cancelButton.querySelector('bdi')).toHaveAttribute('dir', 'auto')
    expect(cancelButton.querySelector('bdi')).toHaveTextContent('file.bin')
    fireEvent.click(cancelButton)
    expect(onSetMissingBinarySimulation).toHaveBeenNthCalledWith(2, 'attachment-1', false)
    expect(onSetMissingBinarySimulation).toHaveBeenCalledTimes(2)

    const unsafeFileNameSurface = /Users|TestUser|secret|\\|file:\/\/|[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/i
    const fileNameElements = Array.from(container.querySelectorAll('bdi'))
    expect(fileNameElements).not.toHaveLength(0)
    for (const element of fileNameElements) {
      expect(element).toHaveTextContent('file.bin')
      expect(element.textContent).not.toMatch(unsafeFileNameSurface)
    }
    for (const button of [
      cancelButton,
      screen.getByRole('button', { name: '檢查附件 file.bin' }),
      screen.getByRole('button', { name: '驗證下載 file.bin' }),
    ]) {
      expect(button).toHaveAccessibleName(/file\.bin/)
      expect(button).not.toHaveAccessibleName(unsafeFileNameSurface)
    }

    const output = container.textContent ?? ''
    expect(output).not.toMatch(/[A-Za-z]:\\|\\\\[^\\]|file:\/\//i)
    expect(output).not.toMatch(/Users|TestUser|secret|\\/i)
    expect(output).not.toMatch(/blob:|data:/i)
    expect(output).not.toMatch(/\b(?:content|storageKey)\b/i)
    expect(output).not.toContain('[1,2,3,4]')
    expect(output).not.toContain('AQIDBA==')
    expect(output).not.toContain('serialized-content')
    expect(output).not.toContain(BOARD_STORAGE_KEY)
    expect(output).not.toContain(JSON.stringify(metadata))
    expect(output).not.toContain(metadata.sha256)
    expect(output).not.toContain(metadata.mimeType)
    expect(output).not.toContain(metadata.importedAt)
    expect(output).not.toContain(metadata.writtenAt)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('arms, cancels, and reports cleanup for one session-local fault target', async () => {
    const storage = new Map<string, string>()
    const repository = new MemoryAttachmentRepository()
    const faults = new DevelopmentFaultController()
    let board: BoardState = {
      elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
    }
    render(
      <DevelopmentDiagnosticsPanel
        storage={storage}
        repository={repository}
        workspaceRepository={new MemoryWorkspaceRepository()}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '下一次附件保存失敗' }))
    expect(screen.getByLabelText('故障注入狀態')).toHaveTextContent('"armed": true')
    fireEvent.click(screen.getByRole('button', { name: '取消故障注入' }))
    expect(screen.getByLabelText('故障注入狀態')).toHaveTextContent('"armed": false')

    faults.arm()
    act(() => { faults.consume('failed-attachment') })
    expect(screen.getByLabelText('故障注入狀態')).toHaveTextContent('"armed": false')
    board = { elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [] }
    fireEvent.click(screen.getByRole('button', { name: '檢查故障清理' }))
    expect(await screen.findByLabelText('故障清理結果')).toHaveTextContent('"cleanupPass": true')
  })

  it('reports repository cleanup inspection errors without an unhandled rejection', async () => {
    const repository = new MemoryAttachmentRepository()
    repository.has = async () => { throw new Error('indexeddb-read-failed') }
    const faults = new DevelopmentFaultController()
    faults.arm()
    faults.consume('failed-attachment')
    render(
      <DevelopmentDiagnosticsPanel
        storage={new Map<string, string>()}
        repository={repository}
        workspaceRepository={new MemoryWorkspaceRepository()}
        getBoard={() => ({
          elements: [], attachments: [], sourceCards: [], selections: [], checkpoints: [],
        })}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '檢查故障清理' }))

    expect(await screen.findByLabelText('故障清理結果')).toHaveTextContent(
      'cleanup-inspection-failed',
    )
  })

  it('maps rejected external diagnostics to fixed codes without exposing sensitive messages', async () => {
    const secret = 'C:\\Users\\TestUser\\secret token=data:text/plain,serialized-content'
    const board = fixtureBoard()
    const repository = new MemoryAttachmentRepository()
    repository.get = async () => { throw new Error(secret) }
    repository.has = async () => { throw new Error(secret) }
    const workspaceRepository = new MemoryWorkspaceRepository()
    workspaceRepository.readLatest = async () => { throw new Error(secret) }
    const faults = new DevelopmentFaultController()
    faults.arm()
    faults.consume('attachment-1')
    render(
      <DevelopmentDiagnosticsPanel
        storage={{
          getItem: () => { throw new Error(secret) },
          setItem: () => { throw new Error(secret) },
        }}
        repository={repository}
        workspaceRepository={workspaceRepository}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '檢查附件 fixture.bin' }))
    expect(await screen.findByLabelText('附件診斷結果'))
      .toHaveTextContent('attachment-inspection-failed')
    fireEvent.click(screen.getByRole('button', { name: '驗證下載 fixture.bin' }))
    expect(await screen.findByLabelText('下載診斷結果'))
      .toHaveTextContent('download-verification-failed')
    fireEvent.click(screen.getByRole('button', { name: '檢查故障清理' }))
    expect(await screen.findByLabelText('故障清理結果'))
      .toHaveTextContent('cleanup-inspection-failed')
    fireEvent.click(screen.getByRole('button', { name: 'Probe reversible corrupt latest' }))
    expect(await screen.findByLabelText('Workspace recovery probe'))
      .toHaveTextContent('workspace-recovery-probe-failed')
    fireEvent.click(screen.getByRole('button', { name: '檢查 persistence 摘要' }))
    expect(await screen.findByLabelText('Persistence 診斷結果'))
      .toHaveTextContent('persistence-inspection-failed')
    expect(document.body).not.toHaveTextContent(secret)
  })

  it('runs bounded non-destructive workspace and missing-attachment probes', async () => {
    const board = fixtureBoard()
    const repository = new MemoryAttachmentRepository()
    const workspaceRepository = new MemoryWorkspaceRepository()
    const faults = new DevelopmentFaultController()
    render(
      <DevelopmentDiagnosticsPanel
        storage={new Map<string, string>()}
        repository={repository}
        workspaceRepository={workspaceRepository}
        getBoard={() => board}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Probe missing attachments' }))
    expect(await screen.findByLabelText('Missing attachment probe')).toHaveTextContent(
      '"missingAttachmentCount": 1',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Probe reversible corrupt latest' }))
    expect(await screen.findByLabelText('Workspace recovery probe')).toHaveTextContent(
      '"recoverySource": "empty"',
    )
    expect(screen.getByLabelText('Workspace recovery probe').textContent).not.toMatch(
      /elements|text|dataURL|bytes|path|token|serialized/i,
    )
  })

  it('controls bounded automatic-checkpoint failures without exposing user data', () => {
    const faults = new DevelopmentFaultController()
    const retryAutomaticCheckpoint = vi.fn(async () => undefined)
    render(
      <DevelopmentDiagnosticsPanel
        storage={new Map<string, string>()}
        repository={new MemoryAttachmentRepository()}
        workspaceRepository={new MemoryWorkspaceRepository()}
        getBoard={() => fixtureBoard()}
        faults={faults}
        simulatedMissingAttachmentIds={new Set<string>()}
        onSetMissingBinarySimulation={vi.fn()}
        onRetryAutomaticCheckpoint={retryAutomaticCheckpoint}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '模擬節點逾時' }))
    expect(screen.getByLabelText('自動節點故障狀態')).toHaveTextContent('operation-timeout')
    fireEvent.click(screen.getByRole('button', { name: '快轉至十五分鐘警告' }))
    expect(screen.getByLabelText('自動節點故障狀態')).toHaveTextContent('900000')
    fireEvent.click(screen.getByRole('button', { name: '立即重試自動節點' }))
    expect(retryAutomaticCheckpoint).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: '取消自動節點故障' }))
    expect(screen.getByLabelText('自動節點故障狀態')).toHaveTextContent('"faultCode": null')
    expect(document.body.textContent).not.toMatch(/path|token|serialized|dataURL/i)
  })
})
