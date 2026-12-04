import ts from 'typescript';

export const EXTENDSCRIPT_RESERVED = new Set(
  'abstract,boolean,break,byte,case,catch,char,class,const,continue,debugger,default,delete,do,double,else,enum,export,extends,false,final,finally,float,for,function,goto,if,implements,import,in,instanceof,int,interface,let,long,native,new,null,package,private,protected,public,return,short,static,super,switch,synchronized,this,throw,throws,transient,true,try,typeof,var,void,volatile,while,with,yield,await'.split(
    ',',
  ),
);

const ES6_PLUS_BINARY_OPERATORS = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskEqualsToken,
]);

/**
 * Validates a regex literal string for Adobe ExtendScript ES3 lexer compatibility.
 * ExtendScript ES3 only allows [gim] flags (no duplicates) and terminates regex literals
 * at unescaped `/` even inside `[...]` character classes.
 */
export function validateEs3RegexLiteral(rawRegex) {
  const issues = [];
  if (typeof rawRegex !== 'string' || !rawRegex.startsWith('/')) {
    issues.push('Malformed regex literal');
    return issues;
  }
  const lastSlash = rawRegex.lastIndexOf('/');
  if (lastSlash <= 0) {
    issues.push('Unterminated regex literal');
    return issues;
  }

  const body = rawRegex.slice(1, lastSlash);
  const flags = rawRegex.slice(lastSlash + 1);

  if (!/^[gim]*$/.test(flags) || new Set(flags).size !== flags.length) {
    issues.push(`Invalid ES3 regex flags "${flags}" (only non-duplicate [gim] allowed)`);
  }

  let inCharClass = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (ch === '/' && inCharClass) {
      issues.push('Unescaped "/" inside regex character class [...]');
    } else if (ch === '/' && !inCharClass) {
      issues.push('Unescaped "/" in regex body');
    }
  }

  return issues;
}

function hasEs5PlusModifier(node) {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  if (!mods) return false;
  for (let i = 0; i < mods.length; i++) {
    const kind = mods[i].kind;
    if (
      kind === ts.SyntaxKind.AsyncKeyword ||
      kind === ts.SyntaxKind.ExportKeyword ||
      kind === ts.SyntaxKind.DefaultKeyword
    ) {
      return true;
    }
  }
  return false;
}

function isSimpleEs3PropertyName(nameNode) {
  return (
    ts.isIdentifier(nameNode) ||
    ts.isStringLiteral(nameNode) ||
    ts.isNumericLiteral(nameNode)
  );
}

function isHandledNonEs3PropertyName(nameNode) {
  return (
    ts.isComputedPropertyName(nameNode) ||
    ts.isNoSubstitutionTemplateLiteral(nameNode) ||
    ts.isPrivateIdentifier(nameNode) ||
    ts.isBigIntLiteral(nameNode)
  );
}

/**
 * Validates an ExtendScript bundle string against strict ECMA-262 ES3 + ExtendScript rules.
 */
export function validateEs3ExtendScript(code, fileName = 'albert-ppro.jsx') {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.ES3, true);
  const parseDiagnostics = (sf.parseDiagnostics || []).map((diag) => {
    const pos =
      typeof diag.start === 'number'
        ? sf.getLineAndCharacterOfPosition(diag.start)
        : { line: 0, character: 0 };
    return {
      line: pos.line + 1,
      column: pos.character + 1,
      message: ts.flattenDiagnosticMessageText(diag.messageText, ' '),
    };
  });

  const counts = {
    remainingCommas: 0,
    catchlessFinally: 0,
    nestedTernary: 0,
    reservedWordUse: 0,
    es3RegexErrors: 0,
    es5PlusErrors: 0,
    nonAsciiCount: 0,
  };
  const violations = [];

  function record(category, node, message) {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push({
      category,
      line: pos.line + 1,
      column: pos.character + 1,
      message,
    });
  }

  function checkNode(node) {
    if (
      (ts.isObjectLiteralExpression(node) && node.properties.hasTrailingComma) ||
      (ts.isArrayLiteralExpression(node) && node.elements.hasTrailingComma) ||
      (ts.isCallExpression(node) && node.arguments.hasTrailingComma) ||
      (ts.isNewExpression(node) && node.arguments && node.arguments.hasTrailingComma) ||
      ((ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)) &&
        node.parameters.hasTrailingComma)
    ) {
      counts.remainingCommas++;
      record('trailingComma', node, 'Trailing comma is not allowed in ExtendScript ES3');
    }

    if (ts.isTryStatement(node) && !node.catchClause && node.finallyBlock) {
      counts.catchlessFinally++;
      record('catchlessFinally', node, 'Catchless try..finally is invalid in ExtendScript ES3');
    }

    if (ts.isConditionalExpression(node) && ts.isConditionalExpression(node.parent)) {
      counts.nestedTernary++;
      record('nestedTernary', node, 'Unparenthesized nested ternary is invalid in ExtendScript ES3');
    }

    if (
      ts.isVariableDeclaration(node) &&
      !ts.isCatchClause(node.parent) &&
      ts.isIdentifier(node.name) &&
      EXTENDSCRIPT_RESERVED.has(node.name.text)
    ) {
      counts.reservedWordUse++;
      record('reservedWord', node, `Reserved word "${node.name.text}" used as variable name`);
    }

    if (ts.isCatchClause(node)) {
      if (!node.variableDeclaration) {
        counts.es5PlusErrors++;
        record('es5Plus', node, 'Optional catch binding (ES2019) is not valid in ES3');
      } else if (
        ts.isIdentifier(node.variableDeclaration.name) &&
        EXTENDSCRIPT_RESERVED.has(node.variableDeclaration.name.text)
      ) {
        counts.reservedWordUse++;
        record(
          'reservedWord',
          node.variableDeclaration,
          `Reserved word "${node.variableDeclaration.name.text}" used in catch clause`,
        );
      }
    }

    if (ts.isParameter(node)) {
      if (ts.isIdentifier(node.name) && EXTENDSCRIPT_RESERVED.has(node.name.text)) {
        counts.reservedWordUse++;
        record('reservedWord', node, `Reserved word "${node.name.text}" used as parameter name`);
      }
      if (node.initializer) {
        counts.es5PlusErrors++;
        record('es5Plus', node, 'Default parameter initializer is not valid in ES3');
      }
      if (node.dotDotDotToken) {
        counts.es5PlusErrors++;
        record('es5Plus', node, 'Rest parameter (...args) is not valid in ES3');
      }
    }

    if (
      (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      EXTENDSCRIPT_RESERVED.has(node.name.text)
    ) {
      counts.reservedWordUse++;
      record('reservedWord', node.name, `Reserved word "${node.name.text}" used as function name`);
    }

    if (ts.isPropertyAssignment(node)) {
      if (ts.isIdentifier(node.name)) {
        if (EXTENDSCRIPT_RESERVED.has(node.name.text)) {
          counts.reservedWordUse++;
          record(
            'reservedWord',
            node.name,
            `Reserved word "${node.name.text}" used as property assignment key`,
          );
        }
      } else if (
        !isSimpleEs3PropertyName(node.name) &&
        !isHandledNonEs3PropertyName(node.name)
      ) {
        counts.reservedWordUse++;
        record(
          'reservedWord',
          node.name,
          `Non-identifier property assignment key "${node.name.getText(sf)}" is invalid in ES3`,
        );
      }
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.name) &&
      EXTENDSCRIPT_RESERVED.has(node.name.text)
    ) {
      counts.reservedWordUse++;
      record('reservedWord', node.name, `Reserved word "${node.name.text}" used as dot property`);
    }

    if (
      ts.isLabeledStatement(node) &&
      ts.isIdentifier(node.label) &&
      EXTENDSCRIPT_RESERVED.has(node.label.text)
    ) {
      counts.reservedWordUse++;
      record('reservedWord', node.label, `Reserved word "${node.label.text}" used as label`);
    }

    if (ts.isRegularExpressionLiteral(node)) {
      const regexIssues = validateEs3RegexLiteral(node.text);
      for (const issue of regexIssues) {
        counts.es3RegexErrors++;
        record('es3Regex', node, `${issue}: ${node.text}`);
      }
    }

    if (
      ts.isArrowFunction(node) ||
      ts.isClassDeclaration(node) ||
      ts.isClassExpression(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isShorthandPropertyAssignment(node) ||
      ts.isComputedPropertyName(node) ||
      ts.isSpreadElement(node) ||
      ts.isSpreadAssignment(node) ||
      ts.isTemplateExpression(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTaggedTemplateExpression(node) ||
      ts.isForOfStatement(node) ||
      ts.isObjectBindingPattern(node) ||
      ts.isArrayBindingPattern(node) ||
      ts.isYieldExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isExportAssignment(node) ||
      ts.isBigIntLiteral(node) ||
      ts.isPrivateIdentifier(node)
    ) {
      counts.es5PlusErrors++;
      record('es5Plus', node, `Non-ES3 syntax node ${ts.SyntaxKind[node.kind]}`);
    }

    if (
      ts.isVariableDeclarationList(node) &&
      (node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0
    ) {
      counts.es5PlusErrors++;
      record('es5Plus', node, 'let/const declaration is not valid in ES3');
    }

    if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.asteriskToken) {
      counts.es5PlusErrors++;
      record('es5Plus', node, 'Generator function (*) is not valid in ES3');
    }

    if (hasEs5PlusModifier(node)) {
      counts.es5PlusErrors++;
      record('es5Plus', node, 'async/export/default modifier is not valid in ES3');
    }

    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node) ||
        ts.isCallExpression(node)) &&
      node.questionDotToken
    ) {
      counts.es5PlusErrors++;
      record('es5Plus', node, 'Optional chaining (?.) is not valid in ES3');
    }

    if (ts.isBinaryExpression(node) && ES6_PLUS_BINARY_OPERATORS.has(node.operatorToken.kind)) {
      counts.es5PlusErrors++;
      record(
        'es5Plus',
        node.operatorToken,
        `Non-ES3 binary operator "${node.operatorToken.getText(sf)}"`,
      );
    }

    if (ts.isNumericLiteral(node) && /^0[bBoO]|_/.test(node.getText(sf))) {
      counts.es5PlusErrors++;
      record('es5Plus', node, `Non-ES3 numeric literal "${node.getText(sf)}"`);
    }

    ts.forEachChild(node, checkNode);
  }

  checkNode(sf);

  const nonAsciiMatches = code.match(/[^\x09\x0a\x0d\x20-\x7e]/g);
  counts.nonAsciiCount = nonAsciiMatches ? nonAsciiMatches.length : 0;

  const ok =
    parseDiagnostics.length === 0 &&
    counts.remainingCommas === 0 &&
    counts.catchlessFinally === 0 &&
    counts.nestedTernary === 0 &&
    counts.reservedWordUse === 0 &&
    counts.es3RegexErrors === 0 &&
    counts.es5PlusErrors === 0 &&
    counts.nonAsciiCount === 0;

  return {
    ok,
    parseDiagnostics,
    ...counts,
    violations,
  };
}

/**
 * Throws a descriptive Error if the ExtendScript bundle fails any ES3 validation check.
 */
export function assertValidEs3ExtendScript(code, fileName = 'albert-ppro.jsx') {
  const result = validateEs3ExtendScript(code, fileName);
  if (result.ok) return result;

  const summary = [];
  if (result.parseDiagnostics.length > 0) {
    summary.push(`${result.parseDiagnostics.length} ES3 parse diagnostic(s)`);
  }
  if (result.remainingCommas > 0) {
    summary.push(`${result.remainingCommas} trailing comma(s)`);
  }
  if (result.catchlessFinally > 0) {
    summary.push(`${result.catchlessFinally} catchless try-finally block(s)`);
  }
  if (result.nestedTernary > 0) {
    summary.push(`${result.nestedTernary} nested ternary expression(s)`);
  }
  if (result.reservedWordUse > 0) {
    summary.push(`${result.reservedWordUse} reserved word identifier/property usage(s)`);
  }
  if (result.es3RegexErrors > 0) {
    summary.push(`${result.es3RegexErrors} ES3 regex literal error(s)`);
  }
  if (result.es5PlusErrors > 0) {
    summary.push(`${result.es5PlusErrors} ES5+/ES6+ syntax construct(s)`);
  }
  if (result.nonAsciiCount > 0) {
    summary.push(`${result.nonAsciiCount} non-ASCII byte(s)`);
  }

  const sampleDetails = [
    ...result.parseDiagnostics.slice(0, 3).map((d) => `L${d.line}:${d.column} ${d.message}`),
    ...result.violations.slice(0, 5).map((v) => `L${v.line}:${v.column} [${v.category}] ${v.message}`),
  ];

  const detailsSuffix = sampleDetails.length > 0 ? ` (${sampleDetails.join('; ')})` : '';
  throw new Error(`ES3 build failed: ${summary.join(', ')} remain in bundle.${detailsSuffix}`);
}
