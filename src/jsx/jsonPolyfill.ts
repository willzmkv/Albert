/* ES3-safe JSON parser & serializer for Adobe ExtendScript */

export function jsonStringify(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  var t = typeof val;
  if (t === 'number') return isFinite(val as number) ? String(val) : 'null';
  if (t === 'boolean') return val ? 'true' : 'false';
  if (t === 'string') return quoteString(val as string);
  if (Object.prototype.toString.call(val) === '[object Array]') {
    var arr = val as unknown[];
    var parts: string[] = [];
    for (var i = 0; i < arr.length; i++) {
      parts.push(jsonStringify(arr[i]));
    }
    return '[' + parts.join(',') + ']';
  }
  if (t === 'object') {
    var obj = val as Record<string, unknown>;
    var pairs: string[] = [];
    for (var k in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined && typeof obj[k] !== 'function') {
        pairs.push(quoteString(k) + ':' + jsonStringify(obj[k]));
      }
    }
    return '{' + pairs.join(',') + '}';
  }
  return 'null';
}

function quoteString(s: string): string {
  var out = '"';
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else {
      var code = s.charCodeAt(i);
      if (code < 32) {
        var hex = code.toString(16);
        while (hex.length < 4) hex = '0' + hex;
        out += '\\u' + hex;
      } else {
        out += ch;
      }
    }
  }
  return out + '"';
}

export function jsonParse(text: string): unknown {
  var at = 0;
  var ch = ' ';

  function error(msg: string): never {
    throw new Error('JSON parse error at ' + at + ': ' + msg);
  }

  function next(c?: string): string {
    if (c && c !== ch) error("Expected '" + c + "' instead of '" + ch + "'");
    ch = text.charAt(at);
    at += 1;
    return ch;
  }

  function white(): void {
    while (ch && ch <= ' ') next();
  }

  function numberVal(): number {
    var str = '';
    if (ch === '-') {
      str = '-';
      next('-');
    }
    while (ch >= '0' && ch <= '9') {
      str += ch;
      next();
    }
    if (ch === '.') {
      str += '.';
      while (next() && ch >= '0' && ch <= '9') str += ch;
    }
    if (ch === 'e' || ch === 'E') {
      str += ch;
      var expSign = next();
      if (expSign === '-' || expSign === '+') {
        str += expSign;
        next();
      }
      while (ch >= '0' && ch <= '9') {
        str += ch;
        next();
      }
    }
    var num = Number(str);
    if (!isFinite(num)) error('Bad number');
    return num;
  }

  function stringVal(): string {
    var str = '';
    if (ch === '"') {
      while (next()) {
        if (ch === '"') {
          next();
          return str;
        }
        if (ch === '\\') {
          next();
          if (ch === 'u') {
            var uffff = 0;
            for (var i = 0; i < 4; i++) {
              var hex = parseInt(next(), 16);
              if (!isFinite(hex)) error('Bad unicode escape');
              uffff = uffff * 16 + hex;
            }
            str += String.fromCharCode(uffff);
          } else if (ch === '"') str += '"';
          else if (ch === '\\') str += '\\';
          else if (ch === '/') str += '/';
          else if (ch === 'b') str += '\b';
          else if (ch === 'f') str += '\f';
          else if (ch === 'n') str += '\n';
          else if (ch === 'r') str += '\r';
          else if (ch === 't') str += '\t';
          else error('Bad escape');
        } else {
          str += ch;
        }
      }
    }
    error('Bad string');
  }

  function wordVal(): boolean | null {
    if (ch === 't') {
      next('t'); next('r'); next('u'); next('e');
      return true;
    }
    if (ch === 'f') {
      next('f'); next('a'); next('l'); next('s'); next('e');
      return false;
    }
    if (ch === 'n') {
      next('n'); next('u'); next('l'); next('l');
      return null;
    }
    error("Unexpected '" + ch + "'");
  }

  function arrayVal(): unknown[] {
    var arr: unknown[] = [];
    if (ch === '[') {
      next('[');
      white();
      if ((ch as string) === ']') {
        next(']');
        return arr;
      }
      while (ch) {
        arr.push(value());
        white();
        if ((ch as string) === ']') {
          next(']');
          return arr;
        }
        next(',');
        white();
      }
    }
    error('Bad array');
  }

  function objectVal(): Record<string, unknown> {
    var obj: Record<string, unknown> = {};
    if (ch === '{') {
      next('{');
      white();
      if ((ch as string) === '}') {
        next('}');
        return obj;
      }
      while (ch) {
        var k = stringVal();
        white();
        next(':');
        obj[k] = value();
        white();
        if ((ch as string) === '}') {
          next('}');
          return obj;
        }
        next(',');
        white();
      }
    }
    error('Bad object');
  }

  function value(): unknown {
    white();
    if (ch === '{') return objectVal();
    if (ch === '[') return arrayVal();
    if (ch === '"') return stringVal();
    if (ch === '-') return numberVal();
    if (ch >= '0' && ch <= '9') return numberVal();
    return wordVal();
  }

  var res = value();
  white();
  if (ch) error('Trailing garbage');
  return res;
}
