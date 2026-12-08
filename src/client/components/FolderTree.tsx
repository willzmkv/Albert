import React from 'react';
import { ChevronDown, ChevronRight, Folder, FolderOpen, Layers } from 'lucide-react';
import type { FolderNode } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { useI18n } from '../useI18n';

const TreeBranch: React.FC<{
  node: FolderNode;
  depth: number;
  selectedPath: string | null;
  expandedFolders: Record<string, boolean>;
  onSelect: (p: string) => void;
  onToggleExpand: (p: string, nextState: boolean) => void;
}> = ({ node, depth, selectedPath, expandedFolders, onSelect, onToggleExpand }) => {
  const expanded =
    Object.prototype.hasOwnProperty.call(expandedFolders, node.path)
      ? Boolean(expandedFolders[node.path])
      : depth === 0;
  const isSelected = selectedPath === node.path;
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <button
        type="button"
        className={`tree-row ${isSelected ? 'selected' : ''}${depth === 0 ? ' is-root' : ''}`}
        style={{ paddingLeft: `${6 + depth * 12}px` }}
        onClick={() => onSelect(node.path)}
      >
        <span
          onClick={(e) => {
            if (!hasChildren) return;
            e.stopPropagation();
            onToggleExpand(node.path, !expanded);
          }}
          style={{ display: 'inline-flex', width: 14, justifyContent: 'center', flexShrink: 0 }}
        >
          {hasChildren ? expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
        </span>
        {expanded && hasChildren ? <FolderOpen size={13} /> : <Folder size={13} />}
        <span className="tree-label" title={node.name}>
          {node.name}
        </span>
        <span className="tree-count">{node.totalCount}</span>
      </button>
      {hasChildren &&
        expanded &&
        node.children.map((ch) => (
          <TreeBranch
            key={ch.id}
            node={ch}
            depth={depth + 1}
            selectedPath={selectedPath}
            expandedFolders={expandedFolders}
            onSelect={onSelect}
            onToggleExpand={onToggleExpand}
          />
        ))}
    </div>
  );
};

export interface FolderTreeProps {
  selectedFolderPathOverride?: string | null;
  onSelectFolderOverride?: (path: string | null) => void;
}

export const FolderTree: React.FC<FolderTreeProps> = ({
  selectedFolderPathOverride,
  onSelectFolderOverride,
}) => {
  const { tx } = useI18n();
  const tree = useAlbertStore((s) => s.tree);
  const items = useAlbertStore((s) => s.items);
  const storeSelectedFolderPath = useAlbertStore((s) => s.selectedFolderPath);
  const expandedFolders = useAlbertStore((s) => s.expandedFolders);
  const storeSetSelectedFolder = useAlbertStore((s) => s.setSelectedFolder);
  const setFolderExpanded = useAlbertStore((s) => s.setFolderExpanded);

  const selectedFolderPath =
    onSelectFolderOverride !== undefined ? (selectedFolderPathOverride ?? null) : storeSelectedFolderPath;
  const setSelectedFolder = onSelectFolderOverride ?? storeSetSelectedFolder;

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span>{tx('Libraries', 'Bibliotecas')}</span>
      </div>
      <div className="tree-scroll">
        <button
          type="button"
          className={`tree-row ${selectedFolderPath === null ? 'selected' : ''}`}
          onClick={() => setSelectedFolder(null)}
        >
          <Layers size={13} />
          <span className="tree-label">{tx('All items', 'Todos os itens')}</span>
          <span className="tree-count">{items.length}</span>
        </button>
        {tree.map((root) => (
          <TreeBranch
            key={root.id}
            node={root}
            depth={0}
            selectedPath={selectedFolderPath}
            expandedFolders={expandedFolders}
            onSelect={(p) => setSelectedFolder(p)}
            onToggleExpand={setFolderExpanded}
          />
        ))}
      </div>
    </aside>
  );
};
