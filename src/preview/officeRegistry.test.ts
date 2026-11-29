import {it,expect} from 'vitest'
import {PreviewRegistry} from './previewRegistry'
import {officePreviewAdapter} from './officePreviewAdapter'
import {officeFixture} from './officeFixtures'
import {OFFICE_MIME} from './documentFormat'
import type {AttachmentMetadata} from '../attachments/attachmentTypes'
it.each(['docx','pptx'] as const)('keeps a %s source preview available',async format=>{
 const blob=new Blob([await officeFixture(format)],{type:OFFICE_MIME[format]})
 const metadata={fileName:`sample.${format}`,mimeType:blob.type,size:blob.size} as AttachmentMetadata
 const result=await new PreviewRegistry([officePreviewAdapter]).create(metadata,blob)
 expect(result).toMatchObject({status:'ready',adapterId:'local-office',preview:{kind:'office',format}})
})
