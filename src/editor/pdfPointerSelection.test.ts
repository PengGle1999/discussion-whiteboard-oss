import {afterEach,expect,it,vi} from 'vitest'
import {attachPdfPointerSelection} from './pdfPointerSelection'
afterEach(()=>{document.body.replaceChildren();window.getSelection()?.removeAllRanges();vi.restoreAllMocks()})
it('selects the line end in whitespace and still supports multiline and reverse drag',()=>{
 const layer=document.createElement('div');document.body.append(layer)
 for(const [i,text] of ['國立勤益科技大學','化工與材料工程系'].entries()){
  const span=document.createElement('span');span.textContent=text;layer.append(span)
  span.getBoundingClientRect=()=>new DOMRect(540,460+i*36,192,24)
 }
 Object.defineProperty(Range.prototype,'getBoundingClientRect',{configurable:true,value:function(this:Range){const i=Array.from(layer.children).indexOf(this.startContainer.parentElement!);return new DOMRect(540+this.startOffset*24,460+i*36,(this.endOffset-this.startOffset)*24,24)}})
 const detach=attachPdfPointerSelection(layer)
 const event=(type:string,x:number,y:number,target:EventTarget)=>{const e=new Event(type,{bubbles:true,cancelable:true});Object.assign(e,{button:0,detail:1,pointerId:1,clientX:x,clientY:y});target.dispatchEvent(e)}
 event('pointerdown',541,472,layer);event('pointerup',740,472,document)
 expect(window.getSelection()?.toString()).toBe('國立勤益科技大學')
 event('pointerdown',541,472,layer);event('pointerup',740,508,document)
 expect(window.getSelection()?.toString()).toBe('國立勤益科技大學化工與材料工程系')
 event('pointerdown',740,472,layer);event('pointerup',541,472,document)
 expect(window.getSelection()?.toString()).toBe('國立勤益科技大學')
 detach();window.getSelection()?.removeAllRanges()
 event('pointerdown',541,472,layer);event('pointerup',740,472,document)
 expect(window.getSelection()?.toString()).toBe('')
})
