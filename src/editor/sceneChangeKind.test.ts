import {expect,it} from 'vitest'
import {createSceneChangeClassifier} from './sceneChangeKind'
it('leaves incomplete adapter state to strict snapshot validation',()=>{
 const classify=createSceneChangeClassifier()
 expect(classify([],{selectedElementIds:{}} as any,{})).toBe('content')
 expect(classify([],{scrollX:NaN,scrollY:0,zoom:{value:1}} as any,{})).toBe('content')
})
it('separates viewport and selection changes from in-place edits and image changes',()=>{
 const classify=createSceneChangeClassifier(),element={id:'a',version:1,versionNonce:1}
 const state={scrollX:0,scrollY:0,zoom:{value:1},selectedElementIds:{}} as any
 const files={a:{id:'a',dataURL:'original',mimeType:'image/png'}} as any
 expect(classify([element],state,files)).toBe('content')
 state.scrollX=100;expect(classify([element],state,files)).toBe('viewport')
 state.zoom.value=0.5;expect(classify([element],state,files)).toBe('viewport')
 state.selectedElementIds={a:true};expect(classify([element],state,files)).toBe('none')
 element.version++;expect(classify([element],state,files)).toBe('content')
 files.a.dataURL='replacement';expect(classify([element],state,files)).toBe('content')
 state.viewBackgroundColor='#fff';expect(classify([element],state,files)).toBe('content')
 expect(classify([],state,files)).toBe('content')
})
