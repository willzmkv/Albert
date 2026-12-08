/**
 * CEP's `getSystemPath('extension')` returns a `file:///` URL (e.g. `file:///C:/Users/me/AppData/...`),
 * not a filesystem path. Convert it before handing it to `fs`/`path`.
 */
export function cepPathToFs(raw: string): string {
  let p = raw.trim();
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURI(p);
    } catch {
      // keep the raw text when it contains a malformed escape
    }
    p = p.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/([A-Za-z]:)/, '$1');
  }
  return p;
}
