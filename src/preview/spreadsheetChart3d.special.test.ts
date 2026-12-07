import {it,expect} from 'vitest'

import {parseChart3d,render3d} from './spreadsheetChart3d'

const ser=(order:number,extra='')=>`<ser><order val="${order}"/><cat><strLit><ptCount val="2"/><pt idx="0"><v>A</v></pt><pt idx="1"><v>B</v></pt></strLit></cat><val><numLit><ptCount val="2"/><pt idx="0"><v>${order+1}</v></pt><pt idx="1"><v>4</v></pt></numLit></val>${extra}</ser>`

const chart=(kind:string,series:string)=>`<chartSpace><chart><plotArea><${kind}>${series}</${kind}></plotArea></chart></chartSpace>`

it('sorts explicit series order and preserves associated values',()=>{const v=parseChart3d(chart('bar3DChart',ser(1)+ser(0)))!;expect(v.kind).toBe('bar3D');expect(v.series.map(s=>s.values[0])).toEqual([1,2])})

it('rejects duplicate series order',()=>expect(parseChart3d(chart('bar3DChart',ser(1)+ser(1)))!.kind).toBe(''))

it('renders exploded pie slices with explicit point colour',()=>{const v=parseChart3d(chart('pie3DChart',ser(0,'<explosion val="20"/><dPt><idx val="1"/><explosion val="40"/><spPr><solidFill><srgbClr val="ff0000"/></solidFill></spPr></dPt>')))!;expect(v.kind).toBe('pie3D');const svg=render3d(v,600,400);expect(svg).toContain('data-explosion="40"');expect(svg).toContain('fill="#ff0000"');expect(svg).not.toMatch(/NaN|Infinity/)})

it('rejects invalid point colours and out-of-range point indices',()=>{for(const p of ['<idx val="2"/>','<idx val="0"/><spPr><solidFill><srgbClr val="bad-color"/></solidFill></spPr>'])expect(parseChart3d(chart('pie3DChart',ser(0,`<dPt>${p}</dPt>`)))!.kind).toBe('')})


it('honours explicit value bounds and reversals with clipped geometry',()=>{const raw=chart('bar3DChart',ser(0)).replace('</plotArea>','<valAx><scaling><min val="2"/><max val="3"/><orientation val="maxMin"/></scaling></valAx><catAx><scaling><orientation val="maxMin"/></scaling></catAx></plotArea>');const v=parseChart3d(raw)!;expect(v.kind).toBe('bar3D');const svg=render3d(v,600,400);expect(svg).toContain('data-axis-min="2"');expect(svg).toContain('data-axis-max="3"');expect(svg).not.toMatch(/NaN|Infinity/)})
it('supports positive logarithmic values and rejects nonpositive ones',()=>{const raw=chart('line3DChart',ser(0)).replace('</plotArea>','<valAx><scaling><logBase val="10"/></scaling></valAx></plotArea>');expect(parseChart3d(raw)!.kind).toBe('line3D');expect(render3d(parseChart3d(raw)!,600,400)).not.toMatch(/NaN|Infinity/);expect(parseChart3d(raw.replace('<v>1</v>','<v>0</v>'))!.kind).toBe('')})

it('keeps very small positive logarithmic values without normalisation underflow',()=>{const raw=chart('line3DChart',ser(0)).replace('<v>1</v>','<v>1e-320</v>').replace('<v>4</v>','<v>1e100</v>').replace('</plotArea>','<valAx><scaling><logBase val="10"/></scaling></valAx></plotArea>');const svg=render3d(parseChart3d(raw)!,600,400);expect(svg).toContain('data-axis-min="1e-320"');expect(svg).not.toMatch(/NaN|Infinity/)})
it('accepts non-contiguous explicit order indices',()=>{expect(parseChart3d(chart('bar3DChart',ser(3)+ser(1)))!.series.map(s=>s.values[0])).toEqual([2,4])})
it('clips horizontal bars along the value coordinate',()=>{const raw=chart('bar3DChart','<barDir val="bar"/>'+ser(0)).replace('</plotArea>','<valAx><scaling><min val="2"/><max val="3"/></scaling></valAx></plotArea>');const svg=render3d(parseChart3d(raw)!,600,400);const paths=[...svg.matchAll(/<path d="([^"]+)"[^>]*data-primitive="bar"/g)];expect(paths.length).toBeGreaterThan(0);for(const path of paths)for(const pair of path[1].matchAll(/[ML]([+-]?[\d.]+),([+-]?[\d.]+)/g)){expect(Number(pair[1])).toBeGreaterThanOrEqual(40);expect(Number(pair[1])).toBeLessThanOrEqual(560)}})
