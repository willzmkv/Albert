import type { WorkspaceModuleId } from '../client/workspace/workspaceTree';

/**
 * The Effects and Effect Controls panels are switched off for now: Premiere's scripting APIs cannot apply a saved
 * transition preset or set transition parameters, so they cannot yet do what Albert promises with excellence. The code
 * stays; only the UI is hidden.
 *
 * This constant is the development switch. Set to `true` on a development checkout, Settings offers "Show experimental
 * panels" (off by default). In a release it is `false`: the panels stay off and the option does not exist, whatever a
 * saved config says.
 */
export const EXPERIMENTAL_PANELS_TOGGLE = false;

export const EXPERIMENTAL_MODULES: ReadonlySet<WorkspaceModuleId> = new Set<WorkspaceModuleId>(['effects', 'controls']);

type PanelsConfig = { experimentalPanels?: boolean } | null | undefined;

/** The rules, with the switch passed in so tests can exercise a development checkout. */
export function experimentalPanelsOnWith(toggle: boolean, config: PanelsConfig): boolean {
  return toggle && config?.experimentalPanels === true;
}

export function disabledModulesWith(toggle: boolean, config: PanelsConfig): ReadonlySet<WorkspaceModuleId> {
  return experimentalPanelsOnWith(toggle, config) ? new Set<WorkspaceModuleId>() : EXPERIMENTAL_MODULES;
}

/** Whether the experimental panels are on for this config (always false where the toggle does not exist). */
export function experimentalPanelsOn(config: PanelsConfig): boolean {
  return experimentalPanelsOnWith(EXPERIMENTAL_PANELS_TOGGLE, config);
}

/** Modules the UI must not offer or open for this config. */
export function disabledModulesFor(config: PanelsConfig): ReadonlySet<WorkspaceModuleId> {
  return disabledModulesWith(EXPERIMENTAL_PANELS_TOGGLE, config);
}
