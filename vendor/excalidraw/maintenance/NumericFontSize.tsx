import {useEffect,useRef,useState} from 'react'

// Mirrored verbatim into the vendored action by the font-live build driver.
// Publish while the original selection exists; blur may occur after unmount.
export const NumericFontSize = ({value,onChange,label}:{value:number|null;onChange:(value:number)=>void;label:string}) => {
  const [draft,setDraft]=useState(value===null?'':String(value))
  const applied=useRef(value)
  useEffect(()=>{applied.current=value;setDraft(value===null?'':String(value))},[value])
  const change=(raw:string)=>{
    setDraft(raw)
    const next=Number(raw)
    if(raw.trim()&&Number.isFinite(next)&&next>=1&&next<=512&&next!==applied.current){
      applied.current=next
      onChange(next)
    }
  }
  const reset=()=>setDraft(applied.current===null?'':String(applied.current))
  return <div style={{display:'flex',gap:4}}>
    <input aria-label={label} type="number" min="1" max="512" step="1" value={draft} placeholder="—" style={{width:60,height:30}}
      onChange={e=>change(e.target.value)} onBlur={reset} onKeyDown={e=>{
        e.stopPropagation()
        if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}
        if(e.key==='Escape'){e.preventDefault();reset()}
      }}/>
    <select aria-label={label+' presets'} value="" style={{width:36,height:30}} onChange={e=>{if(e.target.value)change(e.target.value)}}>
      <option value="">▾</option>{[8,10,12,14,16,18,20,24,28,32,36,48,64,72,96].map(n=><option key={n} value={n}>{n}</option>)}
    </select>
  </div>
}
