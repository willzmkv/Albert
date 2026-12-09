export const ALBERT_CONTROL_SURFACE_PLUGIN_ID = 'Albert.ControlSurface';
export const ALBERT_CONTROL_SURFACE_PLUGIN_NAME = 'Albert Control Surface';
export const ALBERT_CONTROL_SURFACE_FILENAME = 'Albert_ControlSurface.acsrf';
export const ALBERT_CONTROL_SURFACE_PIPE_NAME = '\\\\.\\pipe\\AlbertControlSurface';
export const ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH =
  'C:\\Program Files\\Adobe\\Common\\Plug-ins\\ControlSurface\\Albert_ControlSurface.acsrf';

interface PropListBounds {
  startTagStart: number;
  startTagEnd: number;
  endTagStart: number;
  endTagEnd: number;
  selfClosing: boolean;
}

function findMatchingPropListBounds(xml: string, keyName: string): PropListBounds | null {
  const keyMarker = `<key>${keyName}</key>`;
  const keyIdx = xml.indexOf(keyMarker);
  if (keyIdx < 0) return null;

  const afterKeyIdx = keyIdx + keyMarker.length;
  const tagRegex = /<\/?prop\.list(?:\s*\/)?>/g;
  tagRegex.lastIndex = afterKeyIdx;

  const firstMatch = tagRegex.exec(xml);
  if (!firstMatch || firstMatch[0].startsWith('</')) return null;
  if (xml.slice(afterKeyIdx, firstMatch.index).includes('</prop.pair>')) return null;

  const startTagStart = firstMatch.index;
  const startTagEnd = startTagStart + firstMatch[0].length;
  if (firstMatch[0].endsWith('/>')) {
    return {
      startTagStart,
      startTagEnd,
      endTagStart: startTagEnd,
      endTagEnd: startTagEnd,
      selfClosing: true,
    };
  }

  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(xml)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        return {
          startTagStart,
          startTagEnd,
          endTagStart: match.index,
          endTagEnd: match.index + match[0].length,
          selfClosing: false,
        };
      }
    } else if (!match[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return null;
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function detectLineEnding(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function buildActivePluginPairXml(index: number, pluginId: string, eol: string): string {
  return [
    '<prop.pair>',
    `<key>PluginID${index}</key>`,
    `<ustring>${pluginId}</ustring>`,
    '</prop.pair>',
  ].join(eol);
}

function buildPluginListPairXml(acsrfPath: string, pluginId: string, pluginName: string, eol: string): string {
  return [
    '<prop.pair>',
    `<key>${escapeXmlText(acsrfPath)}</key>`,
    '<prop.list>',
    '<prop.pair>',
    '<key>ID</key>',
    `<ustring>${pluginId}</ustring>`,
    '</prop.pair>',
    '<prop.pair>',
    '<key>Name</key>',
    `<ustring>${pluginName}</ustring>`,
    '</prop.pair>',
    '</prop.list>',
    '</prop.pair>',
  ].join(eol);
}

export function buildDefaultControlSurfaceSettingsXml(
  acsrfPath = ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH
): string {
  const eol = '\r\n';
  return (
    [
      '<?xml version="1.0"?>',
      '<prop.map version="4">',
      '<prop.list>',
      '<prop.pair>',
      '<key>ActivePluginIDs</key>',
      '<prop.list>',
      buildActivePluginPairXml(0, ALBERT_CONTROL_SURFACE_PLUGIN_ID, eol),
      '</prop.list>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>PluginList</key>',
      '<prop.list>',
      buildPluginListPairXml(
        acsrfPath,
        ALBERT_CONTROL_SURFACE_PLUGIN_ID,
        ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
        eol
      ),
      '</prop.list>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>PluginSettingsList</key>',
      '<prop.list/>',
      '</prop.pair>',
      '<prop.pair>',
      '<key>SettingsVersion</key>',
      '<int size="32" type="unsigned">1</int>',
      '</prop.pair>',
      '</prop.list>',
      '</prop.map>',
    ].join(eol) + eol
  );
}

function insertIntoPropListBounds(xml: string, bounds: PropListBounds, entryXml: string, eol: string): string {
  if (bounds.selfClosing) {
    return `${xml.slice(0, bounds.startTagStart)}<prop.list>${eol}${entryXml}${eol}</prop.list>${xml.slice(
      bounds.endTagEnd
    )}`;
  }
  const beforeEnd = xml.slice(0, bounds.endTagStart);
  const needsEolBefore = !beforeEnd.endsWith('\n') && !beforeEnd.endsWith('\r');
  return `${beforeEnd}${needsEolBefore ? eol : ''}${entryXml}${eol}${xml.slice(bounds.endTagStart)}`;
}

/** Ensures `Albert.ControlSurface` is registered in `ControlSurfaceSettings.xml` without disturbing existing plugins. */
export function patchControlSurfaceSettingsXml(
  rawXml: string,
  acsrfPath = ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH
): { xml: string; changed: boolean } {
  const trimmed = rawXml.trim();
  if (!trimmed || !trimmed.includes('<prop.map')) {
    return {
      xml: buildDefaultControlSurfaceSettingsXml(acsrfPath),
      changed: true,
    };
  }

  const eol = detectLineEnding(rawXml);
  let nextXml = rawXml;
  let changed = false;

  const insertRootSection = (sectionXml: string): void => {
    const mapIdx = nextXml.indexOf('<prop.map');
    const firstListOpen = mapIdx >= 0 ? nextXml.indexOf('<prop.list>', mapIdx) : -1;
    if (firstListOpen >= 0) {
      const insertAt = firstListOpen + '<prop.list>'.length;
      nextXml = `${nextXml.slice(0, insertAt)}${eol}${sectionXml}${nextXml.slice(insertAt)}`;
      changed = true;
    }
  };

  const activeBounds = findMatchingPropListBounds(nextXml, 'ActivePluginIDs');
  if (activeBounds) {
    const inner = activeBounds.selfClosing
      ? ''
      : nextXml.slice(activeBounds.startTagEnd, activeBounds.endTagStart);
    const hasAlbertId = inner.includes(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);
    if (!hasAlbertId) {
      let maxIdx = -1;
      const idxRe = /<key>PluginID(\d+)<\/key>/g;
      let idxMatch: RegExpExecArray | null;
      while ((idxMatch = idxRe.exec(inner)) !== null) {
        const parsedIdx = Number.parseInt(idxMatch[1], 10);
        if (Number.isFinite(parsedIdx) && parsedIdx > maxIdx) {
          maxIdx = parsedIdx;
        }
      }
      const pairXml = buildActivePluginPairXml(maxIdx + 1, ALBERT_CONTROL_SURFACE_PLUGIN_ID, eol);
      nextXml = insertIntoPropListBounds(nextXml, activeBounds, pairXml, eol);
      changed = true;
    }
  } else {
    insertRootSection(
      [
        '<prop.pair>',
        '<key>ActivePluginIDs</key>',
        '<prop.list>',
        buildActivePluginPairXml(0, ALBERT_CONTROL_SURFACE_PLUGIN_ID, eol),
        '</prop.list>',
        '</prop.pair>',
      ].join(eol)
    );
  }

  const pluginListBounds = findMatchingPropListBounds(nextXml, 'PluginList');
  if (pluginListBounds) {
    const inner = pluginListBounds.selfClosing
      ? ''
      : nextXml.slice(pluginListBounds.startTagEnd, pluginListBounds.endTagStart);
    const lowerInner = inner.toLowerCase();
    const hasAlbertPath = lowerInner.includes(`<key>${escapeXmlText(acsrfPath).toLowerCase()}</key>`);
    const hasAlbertId = inner.includes(`<ustring>${ALBERT_CONTROL_SURFACE_PLUGIN_ID}</ustring>`);
    if (!hasAlbertPath && !hasAlbertId) {
      const pairXml = buildPluginListPairXml(
        acsrfPath,
        ALBERT_CONTROL_SURFACE_PLUGIN_ID,
        ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
        eol
      );
      nextXml = insertIntoPropListBounds(nextXml, pluginListBounds, pairXml, eol);
      changed = true;
    } else if (hasAlbertId && !hasAlbertPath) {
      const updatedInner = inner.replace(
        /(<prop\.pair>\s*)<key>[^<]*<\/key>(\s*<prop\.list>(?:(?!<\/prop\.list>)[\s\S])*?<ustring>Albert\.ControlSurface<\/ustring>(?:(?!<\/prop\.list>)[\s\S])*?<\/prop\.list>\s*<\/prop\.pair>)/,
        (_all, head: string, tail: string) => `${head}<key>${escapeXmlText(acsrfPath)}</key>${tail}`
      );
      if (updatedInner !== inner) {
        nextXml = `${nextXml.slice(0, pluginListBounds.startTagEnd)}${updatedInner}${nextXml.slice(
          pluginListBounds.endTagStart
        )}`;
        changed = true;
      }
    }
  } else {
    insertRootSection(
      [
        '<prop.pair>',
        '<key>PluginList</key>',
        '<prop.list>',
        buildPluginListPairXml(
          acsrfPath,
          ALBERT_CONTROL_SURFACE_PLUGIN_ID,
          ALBERT_CONTROL_SURFACE_PLUGIN_NAME,
          eol
        ),
        '</prop.list>',
        '</prop.pair>',
      ].join(eol)
    );
  }

  return { xml: nextXml, changed };
}
