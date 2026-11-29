const unsafeDisplayCharacters = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

export function safeDisplayFileName(fileName: string): string {
  const sanitized = fileName.replace(unsafeDisplayCharacters, '')
  const normalized = sanitized.replace(/\\/g, '/')
  if (normalized.endsWith('/') || /^[A-Za-z]:$/.test(normalized)) {
    return 'unnamed-attachment'
  }
  const pathSegments = normalized.split('/').filter(Boolean)
  if (normalized.startsWith('//') && pathSegments.length <= 2) {
    return 'unnamed-attachment'
  }
  const baseName = pathSegments[pathSegments.length - 1] ?? ''
  return baseName === '' || baseName === '.' || baseName === '..'
    ? 'unnamed-attachment'
    : baseName
}
