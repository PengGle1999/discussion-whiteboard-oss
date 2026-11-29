export const EXCALIDRAW_ASSET_PATH = '/'

type ExcalidrawAssetWindow = Window & {
  EXCALIDRAW_ASSET_PATH?: string | string[]
}

if (typeof window !== 'undefined') {
  ;(window as ExcalidrawAssetWindow).EXCALIDRAW_ASSET_PATH = EXCALIDRAW_ASSET_PATH
}
