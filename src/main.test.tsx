import { isValidElement, StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'

const rootRender = vi.hoisted(() => vi.fn())
const createRoot = vi.hoisted(() => vi.fn(() => ({ render: rootRender })))

vi.mock('react-dom/client', () => ({ createRoot }))
vi.mock('./App', () => ({ default: () => null }))

import { BrowserApp } from './main'
import { SharedLibrary } from './shared/SharedLibrary'

describe('main entry', () => {
  it('configures self-hosted Excalidraw assets before the App entry loads', () => {
    expect((window as Window & { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH).toBe('/')
  })

  it('renders App once inside the development StrictMode boundary', () => {
    expect(createRoot).toHaveBeenCalledOnce()
    expect(createRoot).toHaveBeenCalledWith(document.getElementById('root'))
    expect(rootRender).toHaveBeenCalledOnce()
    const rendered = rootRender.mock.calls[0]![0]
    expect(isValidElement(rendered)).toBe(true)
    expect(rendered.type).toBe(StrictMode)
    expect(isValidElement(rendered.props.children)).toBe(true)
    expect(rendered.props.children.type).toBe(SharedLibrary)
    const repository = {} as any
    const app = rendered.props.children.props.children(repository, 'selected-board')
    expect(app.type).toBe(BrowserApp)
    expect(app.props).toMatchObject({ generationRepository: repository, sharedWorkspaceId: 'selected-board' })
  })
})
