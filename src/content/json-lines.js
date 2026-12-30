// Splits a JSON value into display lines of typed tokens. Joining the indent
// and token texts gives the same text as JSON.stringify(value, null, 2).
export function jsonLines(value) {
  const lines = [];
  append(lines, value, 0, null, '');
  return lines;
}

function append(lines, value, depth, key, end) {
  const start = key === null ? [] : [token('key', JSON.stringify(key)), token('mark', ': ')];
  if (value === null || typeof value !== 'object') {
    lines.push({ depth, tokens: [...start, ...scalar(value), ...mark(end)] });
    return;
  }
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  const entries = Array.isArray(value) ? value.map(item => [null, item])
    : Object.entries(value).filter(([, item]) => item !== undefined);
  if (entries.length === 0) {
    lines.push({ depth, tokens: [...start, token('mark', `${open}${close}${end}`)] });
    return;
  }
  lines.push({ depth, tokens: [...start, token('mark', open)] });
  entries.forEach(([name, item], index) => {
    append(lines, item, depth + 1, name, index < entries.length - 1 ? ',' : '');
  });
  lines.push({ depth, tokens: [token('mark', `${close}${end}`)] });
}

function scalar(value) {
  if (typeof value === 'number') return [token('number', JSON.stringify(value))];
  if (typeof value !== 'string') return [token('constant', JSON.stringify(value ?? null))];
  const text = JSON.stringify(value);
  if (!isWebAddress(value)) return [token('string', text)];
  return [token('string', '"'), { ...token('link', text.slice(1, -1)), href: value }, token('string', '"')];
}

function isWebAddress(value) {
  return /^https?:\/\/\S+$/i.test(value) && URL.canParse(value);
}

function mark(text) { return text === '' ? [] : [token('mark', text)]; }
function token(kind, text) { return { kind, text }; }
