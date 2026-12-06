import JSZip from 'jszip'
import {officeFixture} from './officeFixtures'
/** Synthetic public test fixture; page 1 has no raster fallback. */
export async function officeSvgFixture():Promise<ArrayBuffer>{
 const zip=await JSZip.loadAsync(await officeFixture('pptx'))
 zip.file('ppt/media/vector.svg','<?xml version="1.0" encoding="UTF-8"?><!-- Synthetic generator metadata --><svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 640 320"><defs><linearGradient id="shade"><stop offset="0%" stop-color="#008080"/><stop offset="100%" stop-color="#004080"/></linearGradient></defs><rect width="640" height="320" fill="url(#shade)"/><path d="M80 240 L160 60 L240 240 Z" fill="#ffdd00"/><g transform="translate(270 130)"><text x="0" y="0" fill="white" font-family="Arial" font-size="30">SVG VECTOR</text><text x="0" y="50" fill="white" font-family="Arial" font-size="24">Yellow triangle</text></g></svg>')
 // A contrasting PNG fallback: if it is selected the yellow SVG triangle is absent.
 zip.file('ppt/media/fallback.png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',{base64:true})
 const types=await zip.file('[Content_Types].xml')!.async('string')
 zip.file('[Content_Types].xml',types.replace('</Types>','<Default Extension="svg" ContentType="image/svg+xml"/><Default Extension="png" ContentType="image/png"/></Types>'))
 for(let page=1;page<=2;page++){
  const path=`ppt/slides/slide${page}.xml`,slide=await zip.file(path)!.async('string')
  const blip=page===1?'<a:blip r:embed="svgImage"/>':'<a:blip r:embed="pngImage"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="svgImage"/></a:ext></a:extLst></a:blip>'
  const pic=`<p:pic xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:nvPicPr><p:cNvPr id="3" name="Synthetic SVG"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill>${blip}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="914400" y="2000000"/><a:ext cx="6400000" cy="3200000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic>`
  zip.file(path,slide.replace('</p:spTree>',pic+'</p:spTree>').replace(`投影片 ${page} 中文`,page===1?'SVG ONLY - no raster fallback':'SVG + PNG - yellow triangle proves SVG'))
  zip.file(`ppt/slides/_rels/slide${page}.xml.rels`,'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="svgImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/vector.svg"/><Relationship Id="pngImage" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/fallback.png"/></Relationships>')
 }
 return zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'})
}
