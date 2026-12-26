/**
 * Reusable newline-delimited buffer. The launcher feeds `data` chunks
 * straight off the child's stdout (which Node delivers split anywhere —
 * mid-line, mid-character, etc.); this gives each parser a clean
 * line-at-a-time stream and a final `drain()` on close to surface any
 * trailing fragment.
 */
export class LineBuffer {
  private buf = '';

  /** `verbatim` keeps indentation and blank lines: the output is prose, not one event per line. */
  constructor(private readonly verbatim = false) {}

  push(chunk: string): string[] {
    this.buf += chunk;
    const lines: string[] = [];
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      const line = this.clean(this.buf.slice(0, nl));
      this.buf = this.buf.slice(nl + 1);
      if (line || this.verbatim) lines.push(line);
    }
    return lines;
  }

  drain(): string | null {
    const rem = this.clean(this.buf);
    this.buf = '';
    return rem.length > 0 ? rem : null;
  }

  private clean(line: string): string {
    return this.verbatim ? line.replace(/\r$/, '') : line.trim();
  }
}
