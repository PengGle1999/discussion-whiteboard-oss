import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SourceCard } from './attachmentTypes'
import { SourceCardPanel } from './SourceCardPanel'

afterEach(cleanup)

const unavailableCard = (): SourceCard => ({
  id: 'source-1',
  attachmentId: 'attachment-1',
  collapsed: true,
  position: { x: 0, y: 0 },
  annotationIds: [],
  preview: {
    status: 'unavailable',
    adapterId: null,
    adapterVersion: null,
    errorCode: null,
  },
})

const previewCallbacks = () => ({
  onExpand: vi.fn().mockResolvedValue(undefined),
  onCollapse: vi.fn(),
  onTextSelect: vi.fn(),
})

describe('SourceCardPanel', () => {
  it('automatically restores an open PDF once and offers retry if restoration fails', async () => {
    const callbacks=previewCallbacks()
    callbacks.onExpand.mockRejectedValueOnce(new Error('private error')).mockResolvedValue(undefined)
    const card={...unavailableCard(),collapsed:false,preview:{status:'ready' as const,adapterId:'local-pdf',adapterVersion:'1',errorCode:null}}
    render(<SourceCardPanel cards={[{card,fileName:'saved.pdf',size:3,preview:null,unavailable:false}]} onImport={vi.fn()} onDownload={vi.fn()} {...callbacks}/> )
    expect(await screen.findByRole('alert')).toHaveTextContent('文件預覽未能載入')
    expect(callbacks.onExpand).toHaveBeenCalledTimes(1)
    const retry=screen.getByRole('button',{name:'載入預覽 saved.pdf'})
    expect(retry).toHaveTextContent('重試預覽')
    fireEvent.click(retry)
    await waitFor(()=>expect(callbacks.onExpand).toHaveBeenCalledTimes(2))
    expect(document.body).not.toHaveTextContent('private error')
  })
  it('passes dropped files to the importer and renders a collapsed unavailable card', async () => {
    const onImport = vi.fn().mockResolvedValue(undefined)
    const onDownload = vi.fn().mockResolvedValue(undefined)
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={onImport}
        onDownload={onDownload}
        {...previewCallbacks()}
      />,
    )

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: { files: [new File(['xyz'], 'archive.xyz')] },
    })
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1))
    expect(document.querySelector('strong')).toHaveTextContent('archive.xyz')
    expect(screen.getByText('無可用預覽')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '下載 archive.xyz' }))
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('source-1'))
  })

  it('imports every selected file sequentially and resets the file input', async () => {
    const callOrder: string[] = []
    let releaseFirst: (() => void) | undefined
    const firstImport = new Promise<void>((resolve) => { releaseFirst = resolve })
    const onImport = vi.fn(async (file: File) => {
      callOrder.push(`start:${file.name}`)
      if (file.name === 'first.bin') await firstImport
      callOrder.push(`finish:${file.name}`)
    })
    render(<SourceCardPanel cards={[]} onImport={onImport} onDownload={vi.fn()} {...previewCallbacks()} />)
    const input = screen.getByLabelText('拖放任意檔案，或選擇檔案') as HTMLInputElement

    fireEvent.change(input, {
      target: { files: [new File(['1'], 'first.bin'), new File(['2'], 'second.bin')] },
    })
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1))
    expect(callOrder).toEqual(['start:first.bin'])
    releaseFirst?.()
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(2))
    expect(callOrder).toEqual([
      'start:first.bin',
      'finish:first.bin',
      'start:second.bin',
      'finish:second.bin',
    ])
    expect(input.value).toBe('')
  })

  it('reports one import failure without preventing the next file import', async () => {
    const onImport = vi.fn()
      .mockRejectedValueOnce(new Error('quota-exceeded'))
      .mockResolvedValueOnce(undefined)
    render(<SourceCardPanel cards={[]} onImport={onImport} onDownload={vi.fn()} {...previewCallbacks()} />)

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: {
        files: [new File(['1'], 'first.bin'), new File(['2'], 'second.bin')],
      },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent('first.bin: quota-exceeded')
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(2))
  })

  it('reports a download failure without an unhandled rejection', async () => {
    const onDownload = vi.fn().mockRejectedValue(new Error('attachment-missing'))
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={vi.fn()}
        onDownload={onDownload}
        {...previewCallbacks()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '下載 archive.xyz' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('archive.xyz: attachment-missing')
  })

  it('normalizes sensitive import and preview failures to operation-specific codes', async () => {
    const secret = 'C:\\Users\\TestUser\\private token=data:text/plain,serialized-content'
    const onImport = vi.fn().mockRejectedValue(new Error(secret))
    const onExpand = vi.fn().mockRejectedValue(new Error(secret))
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={onImport}
        onDownload={vi.fn()}
        {...previewCallbacks()}
        onExpand={onExpand}
      />,
    )

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: { files: [new File(['secret'], 'private.bin')] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'private.bin: attachment-import-failed',
    )
    fireEvent.click(screen.getByRole('button', { name: '展開 archive.xyz' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'archive.xyz: attachment-preview-failed',
    )
    expect(document.body).not.toHaveTextContent(secret)
  })

  it('falls back safely when an import rejects with a revoked Proxy', async () => {
    const revocable = Proxy.revocable(new Error('native-proxy-secret'), {})
    revocable.revoke()
    render(
      <SourceCardPanel
        cards={[]}
        onImport={vi.fn().mockRejectedValue(revocable.proxy)}
        onDownload={vi.fn()}
        {...previewCallbacks()}
      />,
    )

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: { files: [new File(['secret'], 'proxy.bin')] },
    })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'proxy.bin: attachment-import-failed',
    )
    expect(document.body).not.toHaveTextContent('native-proxy-secret')
  })

  it('falls back safely without invoking an accessor message on preview rejection', async () => {
    const cause = new Error('unused')
    Object.defineProperty(cause, 'message', {
      get: () => { throw new Error('native-getter-secret') },
    })
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={vi.fn()}
        onDownload={vi.fn()}
        {...previewCallbacks()}
        onExpand={vi.fn().mockRejectedValue(cause)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '展開 archive.xyz' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'archive.xyz: attachment-preview-failed',
    )
    expect(document.body).not.toHaveTextContent('native-getter-secret')
  })

  it('does not let an older import rejection overwrite a newer operation error', async () => {
    let rejectImport: ((reason?: unknown) => void) | undefined
    const pendingImport = new Promise<void>((_resolve, reject) => { rejectImport = reject })
    const onImport = vi.fn().mockReturnValue(pendingImport)
    const onDownload = vi.fn().mockRejectedValue(new Error('new-download-error'))
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={onImport}
        onDownload={onDownload}
        {...previewCallbacks()}
      />,
    )

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: { files: [new File(['old'], 'old.bin')] },
    })
    await waitFor(() => expect(onImport).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: '下載 archive.xyz' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'archive.xyz: attachment-download-failed',
    )

    await act(async () => {
      rejectImport?.(new Error('old-import-error'))
      await pendingImport.catch(() => undefined)
    })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'archive.xyz: attachment-download-failed',
    )
  })

  it('removes control and bidi characters from displayed file names without changing import input', async () => {
    const unsafeName = 'archive\u202Ecod.exe\u0000\u0085.xyz'
    const safeName = 'archivecod.exe.xyz'
    const file = new File(['payload'], unsafeName)
    const onImport = vi.fn().mockRejectedValue(new Error('quota-exceeded'))
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: unsafeName, size: 7, preview: null, unavailable: false }]}
        onImport={onImport}
        onDownload={vi.fn()}
        {...previewCallbacks()}
      />,
    )

    fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
      dataTransfer: { files: [file] },
    })

    await waitFor(() => expect(onImport).toHaveBeenCalledWith(file))
    expect(file.name).toBe(unsafeName)
    expect(screen.getByRole('button', { name: `下載 ${safeName}` })).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(`${safeName}: quota-exceeded`)
    const cardElement = document.querySelector('[data-source-card-id="source-1"]')
    expect(cardElement?.textContent).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/)
    expect(cardElement?.querySelectorAll('bdi[dir="auto"]')).toHaveLength(2)
  })

  it.each([
    ['C:\\Users\\private-user\\secret-windows.bin', 'secret-windows.bin'],
    ['/home/private-user/secret-posix.bin', 'secret-posix.bin'],
  ])(
    'shows only the basename when a path-shaped File import fails: %s',
    async (pathShapedName, baseName) => {
      const file = new File(['payload'], pathShapedName)
      const onImport = vi.fn().mockRejectedValue(new Error('quota-exceeded'))
      render(
        <SourceCardPanel
          cards={[]}
          onImport={onImport}
          onDownload={vi.fn()}
          {...previewCallbacks()}
        />,
      )

      fireEvent.drop(screen.getByTestId('attachment-drop-zone'), {
        dataTransfer: { files: [file] },
      })

      await waitFor(() => expect(onImport).toHaveBeenCalledWith(file))
      expect(file.name).toBe(pathShapedName)
      expect(await screen.findByRole('alert')).toHaveTextContent(`${baseName}: quota-exceeded`)
      expect(document.body).not.toHaveTextContent(pathShapedName)
      expect(document.body).not.toHaveTextContent('private-user')
    },
  )

  it('marks the download control as a non-submit button', () => {
    render(
      <SourceCardPanel
        cards={[{ card: unavailableCard(), fileName: 'archive.xyz', size: 3, preview: null, unavailable: false }]}
        onImport={vi.fn()}
        onDownload={vi.fn()}
        {...previewCallbacks()}
      />,
    )

    expect(screen.getByRole('button', { name: '下載 archive.xyz' })).toHaveAttribute('type', 'button')
  })

  it('gives multiple image previews distinct sanitized accessible names', () => {
    const first = unavailableCard()
    first.id = 'source-1'
    first.collapsed = false
    first.preview = { status: 'ready', adapterId: 'native-image', adapterVersion: '1', errorCode: null }
    const second = unavailableCard()
    second.id = 'source-2'
    second.collapsed = false
    second.preview = { status: 'ready', adapterId: 'native-image', adapterVersion: '1', errorCode: null }

    render(
      <SourceCardPanel
        cards={[
          {
            card: first,
            fileName: 'first\u202E.png',
            size: 1,
            preview: { kind: 'image', objectUrl: 'blob:first', mimeType: 'image/png' },
            unavailable: false,
          },
          {
            card: second,
            fileName: 'second\u0000.png',
            size: 1,
            preview: { kind: 'image', objectUrl: 'blob:second', mimeType: 'image/png' },
            unavailable: false,
          },
        ]}
        onImport={vi.fn()}
        onDownload={vi.fn()}
        {...previewCallbacks()}
      />,
    )

    expect(screen.getByRole('img', { name: '附件預覽 first.png' })).toHaveAttribute('src', 'blob:first')
    expect(screen.getByRole('img', { name: '附件預覽 second.png' })).toHaveAttribute('src', 'blob:second')
  })

  it('disables binary-dependent controls while retaining layout collapse', () => {
    const card = unavailableCard()
    card.collapsed = false
    card.preview = {
      status: 'ready',
      adapterId: 'native-image',
      adapterVersion: '1',
      errorCode: null,
    }
    const onDownload = vi.fn().mockResolvedValue(undefined)
    const onExpand = vi.fn().mockResolvedValue(undefined)
    const onCollapse = vi.fn()

    render(
      <SourceCardPanel
        cards={[{
          card,
          fileName: 'missing.png',
          size: 12,
          preview: { kind: 'image', objectUrl: 'blob:missing', mimeType: 'image/png' },
          unavailable: true,
        }]}
        onImport={vi.fn()}
        onDownload={onDownload}
        onExpand={onExpand}
        onCollapse={onCollapse}
        onTextSelect={vi.fn()}
      />,
    )

    const download = screen.getByRole('button', { name: '下載 missing.png' })
    const collapse = screen.getByRole('button', { name: '收合 missing.png' })
    expect(screen.getByText('attachment-missing')).toBeInTheDocument()
    expect(download).toBeDisabled()
    expect(collapse).toBeEnabled()
    expect(screen.queryByRole('img', { name: '附件預覽 missing.png' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '載入預覽 missing.png' })).not.toBeInTheDocument()
    expect(document.querySelector('[data-source-card-id="source-1"]')).toHaveTextContent('12 bytes')

    fireEvent.click(download)
    fireEvent.click(collapse)

    expect(onDownload).not.toHaveBeenCalled()
    expect(onExpand).not.toHaveBeenCalled()
    expect(onCollapse).toHaveBeenCalledWith('source-1')
  })

  it('disables expanding a collapsed card whose binary is unavailable', () => {
    const onExpand = vi.fn().mockResolvedValue(undefined)
    render(
      <SourceCardPanel
        cards={[{
          card: unavailableCard(),
          fileName: 'missing.png',
          size: 12,
          preview: null,
          unavailable: true,
        }]}
        onImport={vi.fn()}
        onDownload={vi.fn()}
        {...previewCallbacks()}
        onExpand={onExpand}
      />,
    )

    const expand = screen.getByRole('button', { name: '展開 missing.png' })
    expect(expand).toBeDisabled()
    fireEvent.click(expand)
    expect(onExpand).not.toHaveBeenCalled()
  })

  it('keeps healthy download and layout controls enabled', async () => {
    const expanded = unavailableCard()
    expanded.id = 'source-expanded'
    expanded.collapsed = false
    expanded.preview = {
      status: 'ready',
      adapterId: 'native-image',
      adapterVersion: '1',
      errorCode: null,
    }
    const collapsed = unavailableCard()
    collapsed.id = 'source-collapsed'
    collapsed.preview = {
      status: 'ready',
      adapterId: 'native-image',
      adapterVersion: '1',
      errorCode: null,
    }
    const onDownload = vi.fn().mockResolvedValue(undefined)
    const onExpand = vi.fn().mockResolvedValue(undefined)
    const onCollapse = vi.fn()

    render(
      <SourceCardPanel
        cards={[
          {
            card: expanded,
            fileName: 'healthy-expanded.png',
            size: 21,
            preview: { kind: 'image', objectUrl: 'blob:expanded', mimeType: 'image/png' },
            unavailable: false,
          },
          {
            card: collapsed,
            fileName: 'healthy-collapsed.png',
            size: 22,
            preview: null,
            unavailable: false,
          },
        ]}
        onImport={vi.fn()}
        onDownload={onDownload}
        onExpand={onExpand}
        onCollapse={onCollapse}
        onTextSelect={vi.fn()}
      />,
    )

    const download = screen.getByRole('button', { name: '下載 healthy-expanded.png' })
    const collapse = screen.getByRole('button', { name: '收合 healthy-expanded.png' })
    const expand = screen.getByRole('button', { name: '展開 healthy-collapsed.png' })
    expect(download).toBeEnabled()
    expect(collapse).toBeEnabled()
    expect(expand).toBeEnabled()
    expect(screen.getByRole('img', { name: '附件預覽 healthy-expanded.png' })).toHaveAttribute(
      'src',
      'blob:expanded',
    )
    expect(document.querySelector('[data-source-card-id="source-expanded"]')).toHaveTextContent('21 bytes')
    expect(document.querySelector('[data-source-card-id="source-collapsed"]')).toHaveTextContent('22 bytes')

    fireEvent.click(download)
    fireEvent.click(collapse)
    fireEvent.click(expand)

    await waitFor(() => expect(onDownload).toHaveBeenCalledWith('source-expanded'))
    expect(onCollapse).toHaveBeenCalledWith('source-expanded')
    await waitFor(() => expect(onExpand).toHaveBeenCalledWith('source-collapsed'))
  })
})

it('distinguishes a canvas preview from a missing original and a removed canvas object',()=>{
 const props={onImport:vi.fn(),onDownload:vi.fn(),...previewCallbacks()}
 const item={card:unavailableCard(),fileName:'book.xlsx',size:3,preview:null,unavailable:false,onCanvas:true}
 const view=render(<SourceCardPanel {...props} cards={[item]}/>)
 expect(screen.getByText('已在畫布顯示')).toBeInTheDocument()
 view.rerender(<SourceCardPanel {...props} cards={[{...item,unavailable:true}]}/>)
 expect(screen.getByText('attachment-missing')).toBeInTheDocument()
 view.rerender(<SourceCardPanel {...props} cards={[{...item,onCanvas:false}]}/>)
 expect(screen.getByText('原檔已保留')).toBeInTheDocument()
})
