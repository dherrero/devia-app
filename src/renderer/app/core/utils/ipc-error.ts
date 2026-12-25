// Strips Electron's "Error invoking remote method 'channel':" prefix so the
// localized message thrown by the use case is shown verbatim.
export function humanizeIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
}
