import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PreviewPane } from './PreviewPane'

afterEach(cleanup)

describe('PreviewPane', () => {
  it('renders markdown as inert text and emits only the confirmed range', () => {
    const onSelect = vi.fn()
    render(
      <PreviewPane
        preview={{ kind: 'text', text: '# title\nsecret', language: 'markdown' }}
        displayFileName="note.md"
        onSelect={onSelect}
      />,
    )
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement

    textarea.setSelectionRange(2, 7)
    fireEvent.select(textarea)
    expect(onSelect).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '確認文字選取' }))

    expect(onSelect).toHaveBeenCalledWith({ start: 2, end: 7 })
    expect(screen.queryByRole('heading', { name: 'title' })).not.toBeInTheDocument()
  })

  it('keeps confirmation disabled without a non-empty selection', () => {
    render(
      <PreviewPane
        preview={{ kind: 'text', text: 'plain text', language: 'plain' }}
        displayFileName="note.txt"
        onSelect={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: '確認文字選取' })).toBeDisabled()
  })
})
