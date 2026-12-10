// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ValetPanel } from '../src/client/components/ValetPanel';

describe('ValetPanel', () => {
  afterEach(cleanup);

  it('is only the buttons: the Trays live in the Plates panel, so the Valet can stay small and docked', () => {
    const { container } = render(<ValetPanel />);
    expect(container.querySelector('.valet-subtab')).toBeNull();
    expect(container.querySelector('.trays-subview')).toBeNull();
    expect(screen.queryByRole('tab', { name: /Trays/ })).toBeNull();
    expect(container.querySelector('.valet-toolbar')).toBeTruthy();
  });
});
