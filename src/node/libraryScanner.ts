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
  discoveredPrfpsets: string[];
}

export interface ScanOptions {
  parseMogrts?: boolean;
  skipStat?: boolean;
  onProgress?: (partial: ScanResult & { libraryName: string }) => void;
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
  const skipStat = options.skipStat ?? false;

  const items: AssetItem[] = [];
  const definitions: MogrtDefinition[] = [];
  const discoveredPrfpsets: string[] = [];
  const tree: FolderNode[] = [];

  for (const lib of libraries) {
    if (!lib.enabled || !fs.existsSync(lib.path)) continue;
    const rootNode = await walkDir(
      lib.path,
      lib.path,
      lib.id,
      lib.name,
      items,
      definitions,
      discoveredPrfpsets,
      parseMogrts,
      skipStat,
      path,
      fs,
    );
    tree.push(rootNode);
    if (options.onProgress) {
      const sortedItems = items.slice().sort((a, b) => a.name.localeCompare(b.name));
      options.onProgress({
        tree: tree.slice(),
        items: sortedItems,
        definitions: definitions.slice(),
        discoveredPrfpsets: discoveredPrfpsets.slice(),
        libraryName: lib.name,
      });
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return { tree, items, definitions, discoveredPrfpsets };
}

async function mapConcurrent<T, R>(
  list: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(list.length);
  let idx = 0;
  async function worker() {
    while (idx < list.length) {
      const cur = idx++;
      results[cur] = await fn(list[cur]);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function walkDir(
  dirPath: string,
  rootPath: string,
  rootId: string,
  displayName: string,
  items: AssetItem[],
  definitions: MogrtDefinition[],
  discoveredPrfpsets: string[],
  parseMogrts: boolean,
  skipStat: boolean,
  path: ReturnType<typeof getNodeModule<'path'>>,
  fs: ReturnType<typeof getNodeModule<'fs'>>,
): Promise<FolderNode> {
  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    return {
      id: hashPath(dirPath),
      name: displayName,
      path: dirPath,
      rootId,
      directCount: 0,
      totalCount: 0,
      children: [],
    };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const subDirs: Array<{ fullPath: string; name: string }> = [];
  let directCount = 0;

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      if (isIgnoredDirName(entry.name)) continue;
      subDirs.push({ fullPath, name: entry.name });
      continue;
    }

    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name);
    const extLower = ext.toLowerCase();

    if (extLower === '.prfpset') {
      discoveredPrfpsets.push(fullPath);
      continue;
    }

    if (isWaveformSidecarFile(entry.name)) continue;
    const kind = classifyExtension(extLower);
    if (!kind) continue;

    let sizeBytes = 0;
    let mtimeMs = 0;
    if (!skipStat) {
      try {
        const stat = await fs.promises.stat(fullPath);
        sizeBytes = stat.size;
        mtimeMs = stat.mtimeMs;
      } catch {
        continue;
      }
    }

    const relDir = path.relative(rootPath, dirPath);
    const asset: AssetItem = {
      id: hashPath(fullPath),
      name: path.basename(entry.name, ext),
      fileName: entry.name,
      ext: extLower,
      kind,
      path: fullPath,
      rootId,
      folderPath: dirPath,
      relativeFolder: relDir === '.' ? '' : relDir,
      sizeBytes,
      mtimeMs,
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
        // Malformed .mogrt stays browsable; edit panel falls back to raw MGT properties.
      }
    }

    items.push(asset);
    directCount++;
  }

  const childResults = await mapConcurrent(subDirs, 12, (sub) =>
    walkDir(
      sub.fullPath,
      rootPath,
      rootId,
      sub.name,
      items,
      definitions,
      discoveredPrfpsets,
      parseMogrts,
      skipStat,
      path,
      fs,
    ),
  );
  const children = childResults.filter((c) => c.totalCount > 0);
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

function normalizeFolderPathForPrefix(rawPath: string): string {
  const norm = rawPath.trim().toLowerCase().replace(/\\/g, '/');
  if (norm === '/') return norm;
  if (/^[a-z]:\/+$/.test(norm)) return norm.slice(0, 3);
  return norm.replace(/\/+$/, '');
}

export function filterAssets(items: AssetItem[], criteria: FilterCriteria): AssetItem[] {
  const q = criteria.query.trim().toLowerCase();
  const rawFolder = criteria.folderPath?.trim() ?? '';
  const folderPrefix = rawFolder ? normalizeFolderPathForPrefix(rawFolder) : null;
  const folderChildPrefix =
    folderPrefix !== null
      ? folderPrefix.endsWith('/')
        ? folderPrefix
        : `${folderPrefix}/`
      : null;

  return items.filter((item) => {
    if (criteria.kind !== 'all' && item.kind !== criteria.kind) return false;
    if (criteria.favoritesOnly && !criteria.favorites.has(item.id)) return false;
    if (folderPrefix !== null && folderChildPrefix !== null) {
      const itemFolder = normalizeFolderPathForPrefix(item.folderPath);
      if (itemFolder !== folderPrefix && !itemFolder.startsWith(folderChildPrefix)) {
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
