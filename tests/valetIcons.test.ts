import { describe, expect, it } from 'vitest';
import { createDefaultValetProfiles } from '../src/node/valetStore';
import { VALET_LUCIDE_ICON_MAP, VALET_TOOLS_META } from '../src/client/components/valetIcons';

describe('Valet icon coverage', () => {
  it('has a lucide icon for every lucide slot in the default profile (no silent Sparkles fallback)', () => {
    const missing: string[] = [];
    for (const profile of createDefaultValetProfiles()) {
      for (const button of profile.buttons) {
        for (const slot of [button.normal, button.alt, button.shift]) {
          if (slot && slot.iconType === 'lucide' && !VALET_LUCIDE_ICON_MAP[slot.iconValue]) {
            missing.push(`${button.id}:${slot.iconValue}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('has a lucide icon for every native tool meta entry', () => {
    const missing = VALET_TOOLS_META.filter((t) => !VALET_LUCIDE_ICON_MAP[t.icon]).map((t) => t.id);
    expect(missing).toEqual([]);
  });

  it('resolves every mapped icon to a renderable component', () => {
    for (const [name, icon] of Object.entries(VALET_LUCIDE_ICON_MAP)) {
      expect(icon, name).toBeDefined();
    }
  });
});
