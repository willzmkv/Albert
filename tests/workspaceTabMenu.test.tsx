// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceRenderer } from '../src/client/components/WorkspaceRenderer';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { addTabToGroup, createWorkspaceTabForState, getGroupOrder } from '../src/client/workspace/workspaceTree';

describe('menu of a workspace tab', () => {
  const before = useAlbertStore.getState().workspace;
  beforeEach(() => {
    useAlbertStore.getState().setWorkspace((ws) =>
      addTabToGroup(ws, getGroupOrder(ws.root)[0].id, createWorkspaceTabForState(ws, 'curves')),
    );
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.getState().setWorkspace(before);
  });

  it('does not let a press on an item start dragging the tab, and closes the tab', () => {
    render(<WorkspaceRenderer />);
    const count = () => Object.keys(useAlbertStore.getState().workspace.tabsById).length;
    const tabs = count();
    fireEvent.click(screen.getAllByRole('button', { name: /Panel menu|Menu do painel/ })[0]);
    const item = screen.getByRole('menuitem', { name: /Close Tab|Fechar Aba/ });
    // The tab prevents the default of a press when it starts a drag; true means that it never got this one.
    expect(fireEvent.pointerDown(item, { button: 0 })).toBe(true);
    fireEvent.click(item);
    expect(count()).toBe(tabs - 1);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
