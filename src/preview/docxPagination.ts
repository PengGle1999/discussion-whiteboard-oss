/** Browser pagination, not Word's layout engine. Keep row-span groups together
 * where possible; oversized blocks continue through bounded clipping windows. */
export function paginateDocxSections(sections:HTMLElement[],limit=100):HTMLElement[]{
 const result:HTMLElement[]=[]
 for(const section of sections){
  const doc=section.ownerDocument,style=doc.defaultView!.getComputedStyle(section)
  const px=(value:string)=>{const n=parseFloat(value)||0;return value.endsWith('pt')?n*96/72:n}
  const paper=px(style.minHeight)||px(style.height)||1122.52
  const top=px(style.paddingTop),bottom=px(style.paddingBottom)
  const capacity=paper-top-bottom
  if(capacity<100||paper>10000)throw new Error('office-page-size')
  const article=section.querySelector<HTMLElement>(':scope > article')
  if(!article){if(result.length>=limit)throw new Error('office-pages');result.push(section);continue}
  let current:HTMLElement|null=null,used=0
  const next=()=>{
   if(result.length>=limit)throw new Error('office-pages')
   const page=section.cloneNode(false) as HTMLElement
   page.style.height=`${paper}px`;page.style.minHeight=`${paper}px`;page.style.overflow='hidden';page.style.boxSizing='border-box'
   current=article.cloneNode(false) as HTMLElement
   current.style.height=`${capacity}px`;current.style.minHeight='0';current.style.overflow='hidden'
   for(const sibling of [...section.children])page.append(sibling===article?current:sibling.cloneNode(true))
   section.before(page);result.push(page);used=0
  }
  const append=(node:HTMLElement,height:number)=>{
   if(height<=capacity){
    if(!current||used+height>capacity+0.5)next()
    current!.append(node);used+=height;return
   }
   // No content is silently discarded when one paragraph/merged row is taller
   // than a page. Each continuation has the same physical paper dimensions.
   for(let offset=0;offset<height;offset+=capacity){
    next();const clip=doc.createElement('div'),inner=node.cloneNode(true) as HTMLElement
    clip.style.cssText=`height:${Math.min(capacity,height-offset)}px;overflow:hidden;position:relative;`
    inner.style.transform=`translateY(-${offset}px)`;clip.append(inner);current!.append(clip);used=Math.min(capacity,height-offset)
   }
  }
  for(const block of [...article.children] as HTMLElement[]){
   const box=block.getBoundingClientRect(),css=doc.defaultView!.getComputedStyle(block)
   if(block.tagName!=='TABLE'){
    append(block.cloneNode(true) as HTMLElement,box.height+px(css.marginTop)+px(css.marginBottom));continue
   }
   const table=block as HTMLTableElement,rows=[...table.rows]
   if(!rows.length){append(table.cloneNode(true) as HTMLElement,box.height);continue}
   for(let first=0;first<rows.length;){
    let end=first+1
    for(let index=first;index<end;index++)for(const cell of [...rows[index].cells])end=Math.min(rows.length,Math.max(end,index+(cell.rowSpan||rows.length-index)))
    const piece=table.cloneNode(false) as HTMLTableElement
    // Freeze column widths from the source so separate table fragments align.
    for(const child of [...table.children])if(child.tagName==='COLGROUP')piece.append(child.cloneNode(true))
    const body=doc.createElement('tbody');piece.append(body)
    for(let index=first;index<end;index++){
     const row=rows[index].cloneNode(true) as HTMLTableRowElement
     ;[...row.cells].forEach((cell,column)=>{
      cell.style.width=`${rows[index].cells[column].getBoundingClientRect().width}px`
      cell.style.boxSizing='border-box'
     })
     body.append(row)
    }
    piece.style.margin='0';piece.style.width=`${box.width}px`
    const height=rows[end-1].getBoundingClientRect().bottom-rows[first].getBoundingClientRect().top
    append(piece,Math.max(0,height));first=end
   }
  }
  if(!current)next()
  section.remove()
 }
 return result
}
