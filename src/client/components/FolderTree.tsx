import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Folder, FolderOpen, Layers } from 'lucide-react';
import type { FolderNode } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';

const TreeBranch: React.FC<{
  node: FolderNode;
  depth: number;
  selectedPath: string | null;
  onSelect: (p: string) => void;
}> = ({ node, depth, selectedPath, onSelect }) => {
  const [expanded, setExpanded] = useState(depth === 0);
  const isSelected = selectedPath === node.path;
  const hasChildren = node.children.length > 0;

  return (
    <div>
      <button
        type="button"
        className={`tree-row ${isSelected ? 'selected' : ''}`}
        style={{ paddingLeft: `${6 + depth * 12}px` }}
        onClick={() => {
          onSelect(node.path);
          if (hasChildren && !expanded) setExpanded(true);
        }}
      >
        <span
          onClick={(e) => {
            if (!hasChildren) return;
            e.stopPropagation();
            setExpanded(!expanded);
          }}
          style={{ display: 'inline-flex', width: 14, justifyContent: 'center' }}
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
            onSelect={onSelect}
          />
        ))}
    </div>
  );
};

export const FolderTree: React.FC = () => {
  const tree = useAlbertStore((s) => s.tree);
  const items = useAlbertStore((s) => s.items);
  const selectedFolderPath = useAlbertStore((s) => s.selectedFolderPath);
  const setSelectedFolder = useAlbertStore((s) => s.setSelectedFolder);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span>Bibliotecas</span>
      </div>
      <div className="tree-scroll">
        <button
          type="button"
          className={`tree-row ${selectedFolderPath === null ? 'selected' : ''}`}
          onClick={() => setSelectedFolder(null)}
        >
          <Layers size={13} />
          <span className="tree-label">Todos os itens</span>
          <span className="tree-count">{items.length}</span>
        </button>
        {tree.map((root) => (
          <TreeBranch
            key={root.id}
            node={root}
            depth={0}
            selectedPath={selectedFolderPath}
            onSelect={(p) => setSelectedFolder(p)}
          />
        ))}
      </div>
    </aside>
  );
};
