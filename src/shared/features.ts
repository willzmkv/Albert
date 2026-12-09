import type { WorkspaceModuleId } from '../client/workspace/workspaceTree';

/**
 * The Effects and Effect Controls panels are switched off for now: Premiere's scripting APIs cannot apply a saved
 * transition preset or set transition parameters, so they cannot yet do what Albert promises with excellence. The code
 * stays; only the UI is hidden.
 *
 * This constant is the development switch. On the development branch it is `true`: Settings then offers "Show
 * experimental panels" (off by default). On the public branch it is set to `false`: the panels stay off and the option
 * does not exist, whatever a saved config says.
 */
export const EXPERIMENTAL_PANELS_TOGGLE = true;

export const EXPERIMENTAL_MODULES: ReadonlySet<WorkspaceModuleId> = new Set<WorkspaceModuleId>(['effects', 'controls']);

/** Whether the experimental panels are on for this config (always false where the toggle does not exist). */
export function experimentalPanelsOn(config: { experimentalPanels?: boolean } | null | undefined): boolean {
  return EXPERIMENTAL_PANELS_TOGGLE && config?.experimentalPanels === true;
}

/** Modules the UI must not offer or open for this config. */
export function disabledModulesFor(config: { experimentalPanels?: boolean } | null | undefined): ReadonlySet<WorkspaceModuleId> {
  return experimentalPanelsOn(config) ? new Set<WorkspaceModuleId>() : EXPERIMENTAL_MODULES;
}
