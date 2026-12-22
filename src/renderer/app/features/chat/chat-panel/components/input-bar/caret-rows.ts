/**
 * Where the caret sits among the VISUAL rows of a textarea (S-101).
 *
 * A textarea does not expose its soft-wrapped rows, so a hidden mirror with
 * the same box and font renders the text up to the caret; a zero-width marker
 * of exactly one line-height then tells which row the caret is on and how
 * many rows the whole text takes. Without layout (unit tests) every height is
 * 0 and the caret counts as being on both the first and the last row, which
 * leaves the logical-line check ('\n') as the only rule.
 */
export interface CaretRows {
  readonly first: boolean;
  readonly last: boolean;
}

const COPIED = [
  'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'letterSpacing',
  'wordSpacing', 'textTransform', 'textIndent', 'tabSize', 'lineHeight',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
] as const;

/** Zero-width space: keeps a trailing empty row alive, as a textarea does. */
const ZWSP = String.fromCharCode(0x200b);

export function caretRows(ta: HTMLTextAreaElement, caret = ta.selectionStart): CaretRows {
  const cs = getComputedStyle(ta);
  const fontSize = parseFloat(cs.fontSize) || 14;
  const lineH = parseFloat(cs.lineHeight) || fontSize * 1.5;
  const padTop = parseFloat(cs.paddingTop) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;

  const mirror = document.createElement('div');
  for (const prop of COPIED) mirror.style[prop] = cs[prop];
  Object.assign(mirror.style, {
    position: 'absolute',
    visibility: 'hidden',
    top: '0',
    left: '-9999px',
    boxSizing: 'border-box',
    border: '0',
    width: `${ta.clientWidth}px`,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
    wordBreak: cs.wordBreak,
  });

  const marker = document.createElement('span');
  Object.assign(marker.style, {
    display: 'inline-block',
    width: '0',
    height: `${lineH}px`,
    verticalAlign: 'top',
  });
  mirror.append(
    document.createTextNode(ta.value.slice(0, caret)),
    marker,
    document.createTextNode(`${ta.value.slice(caret)}${ZWSP}`),
  );

  document.body.appendChild(mirror);
  try {
    const row = Math.round((marker.offsetTop - padTop) / lineH);
    const rows = Math.round((mirror.scrollHeight - padTop - padBottom) / lineH);
    return { first: row <= 0, last: row >= rows - 1 };
  } finally {
    mirror.remove();
  }
}
