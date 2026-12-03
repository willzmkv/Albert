import {
  classifyExtension,
  isIgnoredDirName,
  isWaveformSidecarFile,
  type AssetItem,
  type FolderNode,
  type LibraryRootConfig,
  type MediaKind,
  type MogrtDefinition,
} from '../shared/types';
import { getNodeModule } from './fsBridge';
import { parseMogrtFile } from './mogrtParser';

export interface ScanResult {
  tree: FolderNode[];
  items: AssetItem[];
  definitions: MogrtDefinition[];
}

export interface ScanOptions {
  parseMogrts?: boolean;
}

export interface FilterCriteria {
  query: string;
  kind: MediaKind | 'all';
  favoritesOnly: boolean;
  favorites: Set<string>;
  folderPath: string | null;
}

function hashPath(p: string): string {
  const crypto = getNodeModule('crypto');
  return crypto.createHash('sha1').update(p.toLowerCase()).digest('hex').slice(0, 16);
}

export async function scanLibraries(
  libraries: LibraryRootConfig[],
  options: ScanOptions = {},
): Promise<ScanResult> {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const parseMogrts = options.parseMogrts ?? true;

  const items: AssetItem[] = [];
  const definitions: MogrtDefinition[] = [];
  const tree: FolderNode[] = [];

  for (const lib of libraries) {
    if (!lib.enabled || !fs.existsSync(lib.path)) continue;
    const rootNode = await walkDir(lib.path, lib.path, lib.id, lib.name, items, definitions, parseMogrts, path, fs);
    tree.push(rootNode);
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return { tree, items, definitions };
}

async function walkDir(
  dirPath: string,
  rootPath: string,
  rootId: string,
  displayName: string,
  items: AssetItem[],
  definitions: MogrtDefinition[],
  parseMogrts: boolean,
  path: ReturnType<typeof getNodeModule<'path'>>,
  fs: ReturnType<typeof getNodeModule<'fs'>>,
): Promise<FolderNode> {
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const children: FolderNode[] = [];
  let directCount = 0;

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      if (isIgnoredDirName(entry.name)) continue;
      const childNode = await walkDir(
        fullPath,
        rootPath,
        rootId,
        entry.name,
        items,
        definitions,
        parseMogrts,
        path,
        fs,
      );
      if (childNode.totalCount > 0) {
        children.push(childNode);
      }
      continue;
    }

    if (!entry.isFile()) continue;
    if (isWaveformSidecarFile(entry.name)) continue;
    const ext = path.extname(entry.name);
    const kind = classifyExtension(ext);
    if (!kind) continue;

    let stat;
    try {
      stat = await fs.promises.stat(fullPath);
    } catch {
      continue;
    }

    const relDir = path.relative(rootPath, dirPath);
    const asset: AssetItem = {
      id: hashPath(fullPath),
      name: path.basename(entry.name, ext),
      fileName: entry.name,
      ext: ext.toLowerCase(),
      kind,
      path: fullPath,
      rootId,
      folderPath: dirPath,
      relativeFolder: relDir === '.' ? '' : relDir,
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
    };

    if (kind === 'mogrt' && parseMogrts) {
      try {
        const def = await parseMogrtFile(fullPath);
        asset.capsuleId = def.capsuleId;
        asset.capsuleName = def.capsuleName;
        asset.durationSeconds = def.durationSeconds;
        asset.width = def.width;
        asset.height = def.height;
        definitions.push(def);
      } catch {
        // Malformed .mogrt stays browsable as a file item; edit panel falls back to raw MGT properties.
      }
    }

    items.push(asset);
    directCount++;
  }

  const childTotal = children.reduce((sum, c) => sum + c.totalCount, 0);
  return {
    id: hashPath(dirPath),
    name: displayName,
    path: dirPath,
    rootId,
    directCount,
    totalCount: directCount + childTotal,
    children,
  };
}

export function filterAssets(items: AssetItem[], criteria: FilterCriteria): AssetItem[] {
  const q = criteria.query.trim().toLowerCase();
  const folderPrefix = criteria.folderPath ? criteria.folderPath.toLowerCase() : null;

  return items.filter((item) => {
    if (criteria.kind !== 'all' && item.kind !== criteria.kind) return false;
    if (criteria.favoritesOnly && !criteria.favorites.has(item.id)) return false;
    if (folderPrefix) {
      const itemFolder = item.folderPath.toLowerCase();
      const sep = itemFolder.length > folderPrefix.length ? itemFolder[folderPrefix.length] : '';
      if (itemFolder !== folderPrefix && !(itemFolder.startsWith(folderPrefix) && (sep === '\\' || sep === '/'))) {
        return false;
      }
    }
    if (q) {
      const haystack = `${item.name} ${item.relativeFolder} ${item.capsuleName ?? ''}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}
