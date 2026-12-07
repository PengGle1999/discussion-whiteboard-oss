import {it,expect} from 'vitest'
// @ts-expect-error Node-only independent fixture writer.
import {deflateRawSync,constants} from 'node:zlib'
import {decodeMapBinary} from './spreadsheetMapBinary'
const xml='<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:geoDataEntityQueryResults/></cx:clear>'
const encoded=(s:string,sync=false)=>deflateRawSync(new TextEncoder().encode(s),sync?{finishFlush:constants.Z_SYNC_FLUSH}:{}).toString('base64')
it.each([false,true])('decodes complete and Office sync-flush raw DEFLATE (%s)',async sync=>expect((await decodeMapBinary(encoded(xml,sync))).name).toBe('clear'))
it('rejects invalid base64 and compressed streams',async()=>{await expect(decodeMapBinary('!!!!')).rejects.toThrow();await expect(decodeMapBinary('AA==')).rejects.toThrow()})
it('rejects expansion beyond a caller byte budget',async()=>{await expect(decodeMapBinary(encoded(xml+' '.repeat(5000)),1000)).rejects.toThrow('spreadsheet-map-limit')})
it('rejects entity declarations and wrong roots',async()=>{await expect(decodeMapBinary(encoded('<!DOCTYPE x>'+xml))).rejects.toThrow();await expect(decodeMapBinary(encoded('<clear/>'))).rejects.toThrow()})

import {mapFixture} from './spreadsheetChartMap.test'
import {parseChartExAsync,chartExSvg} from './spreadsheetChartEx'
it('routes a compressed map through the chart preview renderer',async()=>{
 const plain=mapFixture(),clear=plain.match(/<cx:clear>[\s\S]*?<\/cx:clear>/)![0].replace('<cx:clear>','<cx:clear xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex">')
 const binary=plain.replace(/<cx:clear>[\s\S]*?<\/cx:clear>/,`<cx:binary>${encoded(clear,true)}</cx:binary>`)
 const view=await parseChartExAsync(binary);expect(view.kind).toBe('regionMap');expect(chartExSvg(view,600,400)).toContain('data-entity="e" data-value="30"')
})

it('validates large encoded caches without recursive regular-expression backtracking',async()=>{await expect(decodeMapBinary('A'.repeat(700000))).rejects.not.toBeInstanceOf(RangeError)})

it('rejects an unrelated namespace declaration on the decoded root',async()=>{await expect(decodeMapBinary(encoded(xml.replace('<cx:clear xmlns:cx=', '<bad:clear xmlns:bad="urn:wrong" xmlns:cx=').replace('</cx:clear>','</bad:clear>')))).rejects.toThrow()})
