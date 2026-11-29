export type Box={left:number;top:number;right:number;bottom:number}
export function nearestBox(boxes:Box[],x:number,y:number){
 let best=-1,distance=Infinity
 boxes.forEach((b,i)=>{const d=Math.max(b.left-x,0,x-b.right)**2+Math.max(b.top-y,0,y-b.bottom)**2;if(d<distance){distance=d;best=i}})
 return best
}
export function placeDocumentControls(x:number,y:number,width:number,height:number,vw:number,vh:number,bar:Box|null){
 const left=Math.max(8,Math.min(vw-width-8,x))
 let top=Math.max(8,Math.min(vh-height-8,y))
 if(bar&&left<bar.right+8&&left+width>bar.left-8&&top<bar.bottom+8&&top+height>bar.top-8)top=Math.max(8,bar.top-height-8)
 return {left,top}
}
