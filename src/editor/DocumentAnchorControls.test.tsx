import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {DocumentAnchorControls} from './DocumentAnchorControls'
const mock=vi.hoisted(()=>({replace:vi.fn(),close:vi.fn()}))
vi.mock('./insertPdfPage',async original=>({...await original<typeof import('./insertPdfPage')>(),pdfPageDataUrl:async()=> 'data:image/png;base64,AA==',replacePdfPage:mock.replace}))
vi.mock('../preview/documentRuntime',()=>({openDocument:async()=>({close:mock.close,render:async(page:number)=>({page,width:100,height:200,blob:new Blob()})})}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
it.each(['valid','missing','stale'])('returns to the recorded page; source=%s',async mode=>{
 const missing=mode==='missing'
 const source={id:'doc',type:'image',version:4,x:0,y:0,width:100,height:200,customData:{whiteboardPdf:{version:1,attachmentId:'file',page:8}}}
 const note={id:'note',type:'text',version:1,x:200,y:0,width:200,height:60,customData:{whiteboardAnchor:{version:1,targetId:'doc',attachmentId:'file',format:'pdf',position:3}}}
 const root=document.createElement('div'),selected={note:true},scrollToContent=vi.fn(),updateScene=vi.fn(),load=vi.fn(async()=>new Blob())
 const editor={getSceneElements:()=>missing?[note]:[source,note],getAppState:()=>({activeTool:{type:'selection'},selectedElementIds:selected,zoom:{value:1},scrollX:0,scrollY:0,offsetLeft:0,offsetTop:0}),updateScene,scrollToContent}
 render(<DocumentAnchorControls root={{current:root}} api={{current:editor} as any} load={load} mutate={async op=>{if(mode==='stale')selected.note=false;return op()}} disabled={false}/> )
 fireEvent.click(screen.getByRole('button',{name:'回到來源'}))
 if(missing||mode==='stale'){await screen.findByRole('alert');if(missing)expect(load).not.toHaveBeenCalled();expect(updateScene).not.toHaveBeenCalled();expect(mock.replace).not.toHaveBeenCalled()}
 else{await waitFor(()=>expect(mock.replace).toHaveBeenCalledWith(editor,'doc',4,expect.objectContaining({page:3}),expect.any(String),{id:'note',version:1}));expect(scrollToContent).toHaveBeenCalled();expect(mock.close).toHaveBeenCalled()}
})
