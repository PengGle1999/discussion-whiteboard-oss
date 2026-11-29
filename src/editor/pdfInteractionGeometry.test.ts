import {expect,it} from 'vitest'
import {nearestBox,placeDocumentControls} from './pdfInteractionGeometry'

it('keeps a line-end gap on the same line, but allows intentional next-line selection',()=>{
 const boxes=[{left:543,top:459,right:737,bottom:483},{left:543,top:495,right:737,bottom:519}]
 expect(nearestBox(boxes,740,472)).toBe(0)
 expect(nearestBox(boxes,740,507)).toBe(1)
})
it('avoids a wrapped shared bar using the measured control height',()=>{
 const bar={left:8,top:820,right:700,bottom:903}
 const placed=placeDocumentControls(340,870,280,64,1920,911,bar)
 expect(placed.top+64).toBeLessThanOrEqual(bar.top-8)
 expect(placed.left).toBe(340)
})
it('does not move nonoverlapping controls and clamps them into a narrow viewport',()=>{
 expect(placeDocumentControls(800,870,280,32,1920,911,{left:8,top:850,right:600,bottom:903})).toEqual({left:800,top:870})
 expect(placeDocumentControls(500,800,280,64,320,600,null)).toEqual({left:32,top:528})
})
