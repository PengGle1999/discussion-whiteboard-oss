// Exact UI strings only. Never traverse canvas artwork, editors or source text.
export const nativeUiTranslations:Record<string,string>={
  'Find on canvas':'搜尋畫布',
  'Excalidraw links':'Excalidraw 相關連結',
  'Follow us':'追蹤我們',
  'Discord chat':'Discord 社群',
  'Canvas 背景':'畫布背景',
  '重置 canvas':'清空畫布',
  'Crop image':'裁切圖片',
  'Finish image cropping':'完成圖片裁切',
  'Toggle grid':'切換格線',
  'Canvas & Shape properties':'畫布與圖形屬性',
  'Command palette':'指令選單',
  'Create a flowchart from a generic element':'從圖形建立流程圖',
  'Navigate a flowchart':'在流程圖中移動',
  'Show font picker':'選擇更多字型',
  'Arrow Key':'方向鍵',
  'Wheel':'滑鼠中鍵',
  'Generate':'建立',
}
export function translateNativeUi(container:Element,language:'zh-TW'|'en'){
  const dictionary=language==='zh-TW'?nativeUiTranslations:Object.fromEntries(Object.entries(nativeUiTranslations).map(([a,b])=>[b,a]))
  const walker=document.createTreeWalker(container,NodeFilter.SHOW_TEXT)
  while(walker.nextNode()){
    const node=walker.currentNode
    if(node.parentElement?.closest('textarea,input,[contenteditable="true"]'))continue
    const text=node.nodeValue??'',translated=dictionary[text.trim()]
    if(translated)node.nodeValue=text.replace(text.trim(),translated)
  }
}
