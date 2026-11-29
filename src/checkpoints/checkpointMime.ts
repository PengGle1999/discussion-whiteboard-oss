export const GENERIC_BINARY_TRANSPORT_MIME = 'application/octet-stream'

export function toCheckpointTransportMime(logicalMime: string): string {
  return logicalMime === '' ? GENERIC_BINARY_TRANSPORT_MIME : logicalMime
}

export function isCheckpointTransportMime(logicalMime: string, transportMime: string): boolean {
  return transportMime === toCheckpointTransportMime(logicalMime)
}
