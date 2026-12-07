import { Button } from '../../../ui';
import React, { useState } from 'react';
import { Download, File, FolderOpen } from 'lucide-react';
import { LocalFolderNode } from '../../../types/poms';

export function FolderNodeItem({
  node,
  depth,
  onDownload,
}: {
  node: LocalFolderNode;
  depth: number;
  onDownload: (relPath: string, name: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 2);

  if (node.type === 'dir') {
    return (
      <div className="select-none">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg hover:bg-ui-surface-2 text-xs text-right cursor-pointer"
          style={{ paddingRight: `${depth * 18 + 12}px` }}
        >
          <span className="flex items-center gap-2 font-bold text-ui-link">
            <FolderOpen className="w-4 h-4 text-ui-accent shrink-0" />
            <span>{node.name}</span>
          </span>
          <span className="text-[11px] font-mono-num text-ui-muted">
            {node.children ? `${node.children.length} عنصر` : 'فارغ'}
          </span>
        </button>
        {expanded && node.children && node.children.length > 0 && (
          <div className="border-r border-ui-border mr-4">
            {node.children.map((child) => (
              <FolderNodeItem
                key={child.relPath}
                node={child}
                depth={depth + 1}
                onDownload={onDownload}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg hover:bg-ui-surface-2 text-xs"
      style={{ paddingRight: `${depth * 18 + 12}px` }}
    >
      <span className="flex items-center gap-2 text-ui-text truncate">
        <File className="w-3.5 h-3.5 text-ui-muted shrink-0" />
        <span className="truncate">{node.name}</span>
      </span>
      <div className="flex items-center gap-3 shrink-0">
        {node.size !== undefined && (
          <span className="text-[11px] font-mono-num text-ui-muted">
            {Math.max(1, Math.round(node.size / 1024))} KB
          </span>
        )}
        <Button
         
          onClick={() => onDownload(node.relPath, node.name)}
          variant="secondary" size="sm"
        >
          <Download className="w-3 h-3" />
          <span>تنزيل</span>
        </Button>
      </div>
    </div>
  );
}

/** One ministry folder of the follow-up view: the rows are fetched (one page) only when the folder is opened. */
