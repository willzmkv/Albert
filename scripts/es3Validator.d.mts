export interface Es3ParseDiagnostic {
  line: number;
  column: number;
  message: string;
}

export interface Es3Violation {
  category:
    | 'trailingComma'
    | 'catchlessFinally'
    | 'nestedTernary'
    | 'reservedWord'
    | 'es3Regex'
    | 'es5Plus';
  line: number;
  column: number;
  message: string;
}

export type Es3ErrorCountField =
  | 'remainingCommas'
  | 'catchlessFinally'
  | 'nestedTernary'
  | 'reservedWordUse'
  | 'es3RegexErrors'
  | 'es5PlusErrors'
  | 'nonAsciiCount';

export interface Es3ValidationResult {
  ok: boolean;
  parseDiagnostics: Es3ParseDiagnostic[];
  remainingCommas: number;
  catchlessFinally: number;
  nestedTernary: number;
  reservedWordUse: number;
  es3RegexErrors: number;
  es5PlusErrors: number;
  nonAsciiCount: number;
  violations: Es3Violation[];
}

export const EXTENDSCRIPT_RESERVED: ReadonlySet<string>;

export function validateEs3RegexLiteral(rawRegex: string): string[];

export function validateEs3ExtendScript(code: string, fileName?: string): Es3ValidationResult;

export function assertValidEs3ExtendScript(code: string, fileName?: string): Es3ValidationResult;
