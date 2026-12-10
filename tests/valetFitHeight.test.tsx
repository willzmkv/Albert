// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { WorkspaceRenderer } from '../src/client/components/WorkspaceRenderer';
import { createSinglePaneWorkspace } from '../src/client/workspace/workspaceTree';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// The Valet pane takes the height of its buttons, so no empty space is left under them.
describe('Valet pane height', () => {
  let prevWorkspace: unknown;
  let prevConfig: unknown;

  const splitValet = (direction: 'vertical' | 'horizontal') => {
    useAlbertStore.getState().setWorkspace(createSinglePaneWorkspace('browse'));
    useAlbertStore.getState().executeWorkspaceCommand({ type: 'split', direction, placement: 'after', module: 'valet' });
  };
  const setFit = (on: boolean | undefined) =>
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, valetFitHeight: on } } as never);

  beforeEach(() => {
    prevWorkspace = useAlbertStore.getState().workspace;
    prevConfig = useAlbertStore.getState().config;
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState({ workspace: prevWorkspace, config: prevConfig } as never);
  });

  it('is the height of its content when it sits under another pane: a one-row bar, the other pane gets the rest', () => {
    setFit(true);
    splitValet('vertical');
    const { container } = render(<WorkspaceRenderer />);
    const fit = container.querySelector('.ws-group.is-fit-height') as HTMLElement;
    expect(fit).toBeTruthy();
    expect(fit.querySelector('.valet-panel.is-fit.is-ribbon')).toBeTruthy();
    const children = [...container.querySelectorAll('.ws-split-child')] as HTMLElement[];
    expect(children).toHaveLength(2);
    expect(children[1].style.flex).toBe('0 0 auto'); // the Valet takes what it needs
    expect(children[0].style.flexGrow).toBe('1'); // the pane above takes the rest
    expect((container.querySelector('.ws-splitter') as HTMLElement).getAttribute('data-fit')).toBe('true'); // nothing to resize
  });

  it('is on unless it was switched off', () => {
    setFit(undefined);
    splitValet('vertical');
    const { container } = render(<WorkspaceRenderer />);
    expect(container.querySelector('.ws-group.is-fit-height')).toBeTruthy();
  });

  it('keeps the share of the split you gave it when the option is off', () => {
    setFit(false);
    splitValet('vertical');
    const { container } = render(<WorkspaceRenderer />);
    expect(container.querySelector('.ws-group.is-fit-height')).toBeNull();
    expect(container.querySelector('.valet-panel.is-fit')).toBeNull();
    for (const child of container.querySelectorAll('.ws-split-child') as NodeListOf<HTMLElement>) expect(child.style.flexBasis).toMatch(/%$/);
    expect((container.querySelector('.ws-splitter') as HTMLElement).getAttribute('data-fit')).toBeNull();
  });

  it('only applies when the panes are stacked, not side by side', () => {
    setFit(true);
    splitValet('horizontal');
    const { container } = render(<WorkspaceRenderer />);
    expect(container.querySelector('.ws-group.is-fit-height')).toBeNull();
  });

  it('only applies when the Valet is the only tab of its pane', () => {
    setFit(true);
    splitValet('vertical');
    useAlbertStore.getState().executeWorkspaceCommand({ type: 'open-tab', module: 'curves' });
    const { container } = render(<WorkspaceRenderer />);
    expect(container.querySelector('.ws-group.is-fit-height')).toBeNull();
  });
});
