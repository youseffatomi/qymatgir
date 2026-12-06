/**
 * Lightweight PHP serialize/unserialize (the subset needed for WordPress options).
 *
 * Because the Node service writes directly to the options table, it must produce exactly the format
 * that WordPress::maybe_unserialize can read.
 */

export function phpSerialize(value: unknown): string {
  if (value === null || value === undefined) {
    return 'N;';
  }

  if (typeof value === 'boolean') {
    return `b:${value ? 1 : 0};`;
  }

  if (typeof value === 'number') {
    if (Number.isInteger(value)) {
      return `i:${value};`;
    }
    return `d:${value};`;
  }

  if (typeof value === 'string') {
    return `s:${Buffer.byteLength(value, 'utf8')}:"${value}";`;
  }

  if (Array.isArray(value)) {
    let out = `a:${value.length}:{`;
    for (let i = 0; i < value.length; i++) {
      out += `i:${i};${phpSerialize(value[i])}`;
    }
    return out + '}';
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    let out = `a:${entries.length}:{`;
    for (const [key, val] of entries) {
      out += /^-?\d+$/.test(key) ? `i:${parseInt(key, 10)};` : `s:${Buffer.byteLength(key, 'utf8')}:"${key}";`;
      out += phpSerialize(val);
    }
    return out + '}';
  }

  return 'N;';
}

/**
 * A simple equivalent of WordPress's is_serialized(): ordinary values (numbers or
 * plain strings) are returned unchanged, and only serialized strings are parsed.
 */
function isSerializedPhp(value: string): boolean {
  if (value === 'N;') {
    return true;
  }
  if (value.length < 4 || value[1] !== ':') {
    return false;
  }

  const last = value[value.length - 1];
  switch (value[0]) {
    case 's': {
      const quote = value.indexOf('"', 2);
      return quote !== -1 && value.endsWith('";');
    }
    case 'a':
    case 'O':
      return last === '}';
    case 'b':
    case 'i':
    case 'd':
      return last === ';';
    default:
      return false;
  }
}

/** Equivalent to WordPress's maybe_unserialize(). */
export function phpMaybeUnserialize(input: string): unknown {
  return isSerializedPhp(input) ? phpUnserialize(input) : input;
}

export function phpUnserialize(input: string): unknown {
  const buf = Buffer.from(input, 'utf8');
  let i = 0;

  const readUntil = (delimiter: number): string => {
    const start = i;
    while (i < buf.length && buf[i] !== delimiter) {
      i++;
    }
    const text = buf.toString('utf8', start, i);
    i++; // Skip the delimiter.
    return text;
  };

  const parse = (): unknown => {
    const type = String.fromCharCode(buf[i++]);

    switch (type) {
      case 'N':
        i++;
        return null;
      case 'b':
        i++;
        return readUntil(0x3b) === '1';
      case 'i':
        i++;
        return parseInt(readUntil(0x3b), 10);
      case 'd':
        i++;
        return parseFloat(readUntil(0x3b));
      case 's': {
        i++; // ':'
        const length = parseInt(readUntil(0x3a), 10); // Up to ':'
        i++; // Opening string quote.
        const text = buf.toString('utf8', i, i + length);
        i += length;
        i += 2; // Closing quote + ';'
        return text;
      }
      case 'a': {
        i++; // ':'
        const count = parseInt(readUntil(0x3a), 10);
        i++; // '{'
        const entries: Array<[unknown, unknown]> = [];
        for (let c = 0; c < count; c++) {
          const key = parse();
          const val = parse();
          entries.push([key, val]);
        }
        i++; // '}'

        const isList = entries.every(([key], index) => typeof key === 'number' && key === index);
        if (isList) {
          return entries.map(([, val]) => val);
        }

        const obj: Record<string, unknown> = {};
        for (const [key, val] of entries) {
          obj[String(key)] = val;
        }
        return obj;
      }
      default:
        return null;
    }
  };

  return parse();
}
