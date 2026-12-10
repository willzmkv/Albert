import { vi } from 'vitest';

/**
 * The shipped build has EXPERIMENTAL_PANELS_TOGGLE = false, so Effects / Effect Controls are off whatever the config
 * says. Tests that exercise those panels run as a development checkout: use it as
 *   vi.mock('../src/shared/features', () => devFeatures());
 */
export async function devFeatures() {
  const actual = await vi.importActual<typeof import('../../src/shared/features')>('../../src/shared/features');
  return {
    ...actual,
    EXPERIMENTAL_PANELS_TOGGLE: true,
    experimentalPanelsOn: (config: Parameters<typeof actual.experimentalPanelsOn>[0]) => actual.experimentalPanelsOnWith(true, config),
    disabledModulesFor: (config: Parameters<typeof actual.disabledModulesFor>[0]) => actual.disabledModulesWith(true, config),
  };
}
