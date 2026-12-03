import { jsonParse, jsonStringify } from './jsonPolyfill';

export interface TextPatch {
  text?: string;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  variant?: 'normal' | 'all_caps' | 'small_caps';
}

export interface DecodedTextInfo {
  text: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  variant: 'normal' | 'all_caps' | 'small_caps';
  canEditFont: boolean;
  canEditSize: boolean;
  canEditStyle: boolean;
}

function cloneObj(src: Record<string, unknown>): Record<string, unknown> {
  var out: Record<string, unknown> = {};
  for (var k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) {
      out[k] = src[k];
    }
  }
  return out;
}

export function decodeTextParamJson(rawJson: string): DecodedTextInfo {
  var obj = jsonParse(rawJson) as Record<string, unknown>;
  var hasNew = 'fonteditinfo' in obj && obj.fonteditinfo != null;
  var info = hasNew ? (obj.fonteditinfo as Record<string, unknown>) : obj;

  var fontVal = hasNew ? info.fontEditValue : (info.fontEditValue as unknown[])[0];
  var sizeVal = hasNew ? info.fontSizeEditValue : (info.fontSizeEditValue as unknown[])[0];
  var boldVal = hasNew ? info.fontFSBoldValue : (info.fontFSBoldValue as unknown[])[0];
  var italicVal = hasNew ? info.fontFSItalicValue : (info.fontFSItalicValue as unknown[])[0];
  var allCaps = hasNew ? info.fontFSAllCapsValue : (info.fontFSAllCapsValue as unknown[])[0];
  var smallCaps = hasNew ? info.fontFSSmallCapsValue : (info.fontFSSmallCapsValue as unknown[])[0];

  var variant: 'normal' | 'all_caps' | 'small_caps' = 'normal';
  if (allCaps) variant = 'all_caps';
  else if (smallCaps) variant = 'small_caps';

  return {
    text: String(obj.textEditValue != null ? obj.textEditValue : ''),
    fontFamily: String(fontVal != null ? fontVal : ''),
    fontSize: Number(sizeVal != null ? sizeVal : 40),
    bold: Boolean(boldVal),
    italic: Boolean(italicVal),
    variant: variant,
    canEditFont: Boolean(info.capPropFontEdit),
    canEditSize: Boolean(info.capPropFontSizeEdit),
    canEditStyle: Boolean(info.capPropFontFauxStyleEdit),
  };
}

export function encodeTextParamJson(rawJson: string, patch: TextPatch): string {
  var obj = cloneObj(jsonParse(rawJson) as Record<string, unknown>);
  var hasNew = 'fonteditinfo' in obj && obj.fonteditinfo != null;

  if (patch.text !== undefined && patch.text !== null) {
    obj.textEditValue = patch.text;
    if (!hasNew) {
      obj.fontTextRunLength = [patch.text.length];
    }
  }

  if (hasNew) {
    var info = cloneObj(obj.fonteditinfo as Record<string, unknown>);
    if (patch.fontFamily !== undefined) info.fontEditValue = patch.fontFamily;
    if (patch.fontSize !== undefined) info.fontSizeEditValue = patch.fontSize;
    if (patch.bold !== undefined) info.fontFSBoldValue = patch.bold;
    if (patch.italic !== undefined) info.fontFSItalicValue = patch.italic;
    if (patch.variant !== undefined) {
      info.fontFSAllCapsValue = patch.variant === 'all_caps';
      info.fontFSSmallCapsValue = patch.variant === 'small_caps';
    }
    obj.fonteditinfo = info;
  } else {
    if (patch.fontFamily !== undefined) obj.fontEditValue = [patch.fontFamily];
    if (patch.fontSize !== undefined) obj.fontSizeEditValue = [patch.fontSize];
    if (patch.bold !== undefined) obj.fontFSBoldValue = [patch.bold];
    if (patch.italic !== undefined) obj.fontFSItalicValue = [patch.italic];
    if (patch.variant !== undefined) {
      obj.fontFSAllCapsValue = [patch.variant === 'all_caps'];
      obj.fontFSSmallCapsValue = [patch.variant === 'small_caps'];
    }
  }

  return jsonStringify(obj);
}

export function premiere255ToColor01(rgba: number[]): [number, number, number] {
  return [rgba[1] / 255, rgba[2] / 255, rgba[3] / 255];
}

export function color01ToPremiere255(rgb: number[]): [number, number, number, number] {
  return [
    1,
    Math.round(rgb[0] * 255),
    Math.round(rgb[1] * 255),
    Math.round(rgb[2] * 255),
  ];
}

export function pointNormalizedToPixels(pt: number[], width: number, height: number): [number, number] {
  return [pt[0] * width, pt[1] * height];
}

export function pointPixelsToNormalized(px: number[], width: number, height: number): [number, number] {
  var w = width > 0 ? width : 1920;
  var h = height > 0 ? height : 1080;
  return [px[0] / w, px[1] / h];
}

export function dropdownToUi(zeroBasedIndex: number): number {
  return zeroBasedIndex + 1;
}

export function dropdownToPremiere(oneBasedIndex: number): number {
  return oneBasedIndex - 1;
}

function arrayContainsStr(arr: string[], target: string): boolean {
  for (var i = 0; i < arr.length; i++) {
    if (arr[i] === target) return true;
  }
  return false;
}

export function intersectClipParamNames(lists: string[][]): string[] {
  if (lists.length === 0) return [];
  var first = lists[0];
  var result: string[] = [];
  for (var i = 0; i < first.length; i++) {
    var name = first[i];
    var presentInAll = true;
    for (var j = 1; j < lists.length; j++) {
      if (!arrayContainsStr(lists[j], name)) {
        presentInAll = false;
        break;
      }
    }
    if (presentInAll && !arrayContainsStr(result, name)) {
      result.push(name);
    }
  }
  return result;
}
