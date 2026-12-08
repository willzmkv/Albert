import type { EffectStackPreset, InstalledEffectCategory } from './types';

export interface CatalogEffectEntry {
  key: string;
  name: string;
  kind: InstalledEffectCategory;
  vendor: string;
  folderPath: string[];
  folderLabel: string;
}

export interface CatalogFolderNode {
  id: string;
  name: string;
  path: string;
  totalCount: number;
  children: CatalogFolderNode[];
  entries: CatalogEffectEntry[];
}

export function classifyEffectVendor(
  name: string,
  kind: InstalledEffectCategory,
): string {
  const n = name.trim();
  const lower = n.toLowerCase();

  if (n.startsWith('S_') || lower.includes('sapphire')) return 'Sapphire';
  if (n.startsWith('BCC') || lower.includes('boris') || lower.includes('mocha')) {
    return 'BorisFX / Mocha';
  }
  if (n.startsWith('uni.') || lower.includes('universe')) return 'Red Giant Universe';
  if (lower.includes('film impact') || n.startsWith('Impact ')) return 'Film Impact';
  if (lower.includes('neat video') || lower.includes('reduce noise v')) return 'Neat Video';
  if (lower.includes('twixtor') || lower.includes('rsmb') || lower.includes('reel smart')) {
    return 'RE:VisionFX';
  }
  if (lower.includes('dehancer')) return 'Dehancer';
  if (lower.includes('filmconvert')) return 'FilmConvert';
  if (lower.includes('newblue') || n.startsWith('NB ')) return 'NewBlue';
  if (lower.includes('optical flare') || lower.includes('saber') || lower.includes('twitch')) {
    return 'Video Copilot';
  }
  if (
    lower.includes('optical glow') ||
    lower.includes('chromatic') ||
    lower.includes('primatte') ||
    lower.includes('supercomp') ||
    lower.includes('kingpin') ||
    lower.includes('reflection') ||
    lower.includes('spot clone') ||
    lower.includes('bang') ||
    lower.includes('depth generator') ||
    lower.includes('rg ') ||
    lower.includes('vfx shadow')
  ) {
    return 'Red Giant VFX';
  }
  if (
    lower.includes('colorista') ||
    lower.includes('looks') ||
    lower.includes('mojo') ||
    lower.includes('cosmo') ||
    lower.includes('denoiser') ||
    lower.includes('renoiser') ||
    lower.includes('magic bullet') ||
    n.startsWith('MB ')
  ) {
    return 'Magic Bullet';
  }
  if (
    lower.includes('shine') ||
    lower.includes('starglow') ||
    lower.includes('3d stroke') ||
    lower.includes('trapcode')
  ) {
    return 'Trapcode';
  }
  if (lower.includes('ntsc') || lower.includes('good gold')) return 'Good Gold / Retro';

  if (kind === 'audioEffect' || kind === 'audioTransition') {
    if (lower.includes('fabfilter') || n.startsWith('Pro-')) return 'FabFilter';
    if (lower.includes('waves') || lower.includes('c1 ') || lower.includes('cla-')) return 'Waves';
    if (lower.includes('izotope') || lower.includes('ozone') || lower.includes('rx ')) return 'iZotope';
    if (lower.includes('valhalla')) return 'Valhalla DSP';
    if (lower.includes('soundtoys')) return 'Soundtoys';
    return classifyAudioNativeFolder(n) ? 'Premiere Nativos' : 'Áudio / VST';
  }

  if (kind === 'videoTransition') {
    return classifyVideoTransitionFolder(n) ? 'Transições Vídeo' : 'Transições Terceiros';
  }

  return 'Premiere Nativos';
}

function classifySapphireSubfolder(lower: string): string {
  if (/blur|sharpen|rackdefocus|defocus|convolve|edgeblur|zblur/.test(lower)) return 'S_Blur+Sharpen';
  if (/glow|glare|glint|lensflare|light|rays|sparkle|streak|flash|aurora/.test(lower)) return 'S_Lighting';
  if (/distort|shake|warp|ripple|stretch|twist|whirl|bulge|lens/.test(lower)) return 'S_Distort';
  if (/wipe|dissolve|swish|whipl|card|slide|flutter|transition/.test(lower)) return 'S_Transitions';
  if (/grain|noise|sketch|cartoon|halftone|mosaic|scanlines|film|vhs|pixel|edge|emboss/.test(lower)) {
    return 'S_Stylize';
  }
  if (/cloud|fractal|grid|gradient|lightning|zap|caustics|aurora/.test(lower)) return 'S_Render';
  if (/flicker|time|trails|frame|echo|freeze|strobe/.test(lower)) return 'S_Time';
  if (/clamp|duotone|gamma|hue|monochrome|tint|threshold|invert|vignette|bleach|lut/.test(lower)) {
    return 'S_Adjust';
  }
  return 'S_Geral';
}

function classifyBccSubfolder(lower: string): string {
  if (/blur|defocus|rack|Gaussian|directional/.test(lower)) return 'BCC Blur';
  if (/glow|light|glint|rays|glare|flare|spotlight/.test(lower)) return 'BCC Lights';
  if (/color|tone|curves|grade|lut|tint|correct|hue|saturation|levels|vignette/.test(lower)) {
    return 'BCC Color & Tone';
  }
  if (/art|sketch|cartoon|paint|charcoal|watercolor|prism/.test(lower)) return 'BCC Art Looks';
  if (/particle|snow|rain|fire|smoke|sparks/.test(lower)) return 'BCC Particles';
  if (/3d|dve|extrude|corner|pin|sphere|cube|perspective/.test(lower)) return 'BCC Perspective';
  if (/mocha|match|stabiliz|track/.test(lower)) return 'Mocha / Match Move';
  if (/wipe|dissolve|swish|transition|lens/.test(lower)) return 'BCC Transitions';
  if (/time|velocity|optical flow|jitter|flicker|strobe/.test(lower)) return 'BCC Time';
  return 'BCC Stylize & Geral';
}

function classifyUniverseSubfolder(lower: string): string {
  if (/blur|focus/.test(lower)) return 'Blur';
  if (/glow|glint|light|chromatic|holo|ecto/.test(lower)) return 'Glow & Light';
  if (/distort|camera|shake|glitch|ripples|prism/.test(lower)) return 'Distort';
  if (/vhs|retro|grain|finisher|film|cinema/.test(lower)) return 'Retro & Film';
  if (/wipe|transition|slide|carousel|flash|flicker cut|zoom/.test(lower)) return 'Transitions';
  if (/text|type|hud|counter|typography/.test(lower)) return 'Motion & Text';
  if (/grid|fractal|line|background/.test(lower)) return 'Generators';
  return 'Stylize & Utilities';
}

const VIDEO_NATIVE_RULES: Array<[string, RegExp]> = [
  [
    'Adjust',
    /^(auto color|auto contrast|auto levels|convolution kernel|extract|levels|lighting effects|procamp|shadow\/highlight|cor autom|contraste autom|níveis|niveis)/i,
  ],
  [
    'Blur & Sharpen',
    /(blur|sharpen|flicker|desfoque|nitidez|nitido|nítido)/i,
  ],
  [
    'Channel',
    /^(arithmetic|blend|calculations|compound arithmetic|invert|set matte|solid composite|mesclar|inverter)/i,
  ],
  [
    'Color Correction',
    /(brightness|contrast|change color|change to color|channel mixer|color balance|color pass|color replace|equalize|fast color|leave color|luma corrector|luma curve|lumetri|rgb color|rgb curves|three-way color|tint|video limiter|sdr conform|gamma correction|matiz|corre|equil[ií]brio de cor|curvas)/i,
  ],
  [
    'Distort',
    /(corner pin|lens distortion|magnify|mirror|espelhar|offset|rolling shutter|spherize|transform|turbulent displace|twirl|warp stabilizer|estabilizador|wave warp|deformar)/i,
  ],
  [
    'Generate',
    /(4-color gradient|cell pattern|checkerboard|circle|ellipse|eyedropper|grid|lens flare|lightning|paint bucket|ramp|write-on|grade|gradiente)/i,
  ],
  ['Image Control', /(black & white|preto e branco)/i],
  ['Immersive Video', /^vr\s+/i],
  [
    'Keying',
    /(key|matte|chave ultra|chroma)/i,
  ],
  ['Noise & Grain', /(dust & scratches|median|^noise\b|noise alpha|noise hls|ru[ií]do)/i],
  [
    'Perspective',
    /(basic 3d|3d b[aá]sico|bevel alpha|bevel edges|drop shadow|radial shadow|sombra)/i,
  ],
  [
    'Stylize',
    /(alpha glow|brush strokes|color emboss|emboss|find edges|mosaic|posterize(?!\s*time)|replicate|roughen edges|strobe light|texturize|threshold)/i,
  ],
  ['Time', /^(echo|posterize time|tempo de posteriza|time difference)/i],
  ['Transform', /^(auto reframe|crop|cortar|edge feather|feather|horizontal flip|vertical flip|virar)/i],
  [
    'Transition',
    /(block dissolve|gradient wipe|linear wipe|radial wipe|venetian blinds)/i,
  ],
  ['Utility', /^(cineon converter|lut|ascii)/i],
  ['Video', /^(clip name|metadata|simple text|timecode|c[oó]digo de tempo)/i],
];

const AUDIO_NATIVE_RULES: Array<[string, RegExp]> = [
  [
    'Amplitude and Compression',
    /(amplify|amplificar|channel volume|deesser|dynamics|hard limiter|limitador|multiband compressor|single-band compressor|tube-modeled|vocal enhancer|speech volume)/i,
  ],
  ['Delay and Echo', /(analog delay|multitap delay|^delay$|^echo$|atraso)/i],
  [
    'Filter and EQ',
    /(bandpass|bass|fft filter|graphic equalizer|equalizador|highpass|lowpass|notch filter|parametric equalizer|scientific filter|simple notch|treble)/i,
  ],
  ['Modulation', /(chorus|flanger|phaser)/i],
  [
    'Noise Reduction/Restoration',
    /(adaptive noise|automatic click|dehummer|denoise|dereverb|reduc)/i,
  ],
  ['Reverb', /(convolution reverb|studio reverb|surround reverb|^reverb$)/i],
  [
    'Special',
    /(distortion|fill left|fill right|guitar suite|^invert$|loudness|mastering|spectral|swap channels)/i,
  ],
  ['Stereo Imagery', /(center channel|stereo expander|panner)/i],
  ['Time and Pitch', /^(balance|equil[ií]brio|mute|sem som|pitch shifter|stretch|volume)$/i],
];

const VIDEO_TRANSITION_RULES: Array<[string, RegExp]> = [
  ['3D Motion', /(cube spin|flip over)/i],
  ['Dissolve', /(dissolve|dip to black|dip to white|morph cut)/i],
  ['Immersive Video', /^vr\s+/i],
  ['Iris', /^iris\s+/i],
  ['Page Peel', /^page\s+/i],
  ['Slide', /^(band slide|center split|push|slide|split|whip)/i],
  [
    'Wipe',
    /(wipe|barn doors|checker|inset|paint splatter|pinwheel|random blocks|spiral boxes|venetian blinds|zig-zag)/i,
  ],
  ['Zoom', /(cross zoom)/i],
];

function classifyAudioNativeFolder(name: string): string | null {
  const n = name.trim();
  for (const [folder, re] of AUDIO_NATIVE_RULES) {
    if (re.test(n)) return folder;
  }
  return null;
}

function classifyVideoTransitionFolder(name: string): string | null {
  const n = name.trim();
  for (const [folder, re] of VIDEO_TRANSITION_RULES) {
    if (re.test(n)) return folder;
  }
  return null;
}

export function classifyEffectFolderPath(
  name: string,
  kind: InstalledEffectCategory,
  vendor = classifyEffectVendor(name, kind),
): string[] {
  const n = name.trim();
  const lower = n.toLowerCase();

  if (kind === 'audioEffect') {
    const audioNative = classifyAudioNativeFolder(n);
    if (audioNative) return ['Audio Effects', audioNative];
    return ['Audio Effects', vendor === 'Premiere Nativos' ? 'Outros Áudio' : vendor];
  }

  if (kind === 'audioTransition') {
    if (/constant gain|constant power|exponential fade/i.test(n)) {
      return ['Audio Transitions', 'Crossfade'];
    }
    return ['Audio Transitions', vendor === 'Premiere Nativos' ? 'Outras Transições' : vendor];
  }

  if (kind === 'videoTransition') {
    if (vendor === 'Transições Vídeo' || vendor === 'Premiere Nativos') {
      const vtFolder = classifyVideoTransitionFolder(n);
      if (vtFolder) return ['Video Transitions', vtFolder];
      return ['Video Transitions', 'Outras Transições'];
    }
    return ['Video Transitions', vendor];
  }

  // videoEffect
  if (vendor === 'Sapphire') {
    return ['Video Effects', 'Sapphire', classifySapphireSubfolder(lower)];
  }
  if (vendor === 'BorisFX / Mocha') {
    return ['Video Effects', 'BorisFX / Mocha', classifyBccSubfolder(lower)];
  }
  if (vendor === 'Red Giant Universe') {
    return ['Video Effects', 'Red Giant Universe', classifyUniverseSubfolder(lower)];
  }
  if (vendor !== 'Premiere Nativos') {
    return ['Video Effects', vendor];
  }

  for (const [folder, re] of VIDEO_NATIVE_RULES) {
    if (re.test(n)) return ['Video Effects', folder];
  }
  return ['Video Effects', 'Outros Efeitos'];
}

export function flattenCatalogEffects(catalog: {
  videoEffects: string[];
  audioEffects: string[];
  videoTransitions: string[];
  audioTransitions: string[];
}): CatalogEffectEntry[] {
  const out: CatalogEffectEntry[] = [];
  const pushList = (arr: string[], kind: InstalledEffectCategory) => {
    for (const name of arr) {
      const vendor = classifyEffectVendor(name, kind);
      const folderPath = classifyEffectFolderPath(name, kind, vendor);
      out.push({
        key: `${kind}:${name}`,
        name,
        kind,
        vendor,
        folderPath,
        folderLabel: folderPath.join(' / '),
      });
    }
  };
  pushList(catalog.videoEffects, 'videoEffect');
  pushList(catalog.audioEffects, 'audioEffect');
  pushList(catalog.videoTransitions, 'videoTransition');
  pushList(catalog.audioTransitions, 'audioTransition');
  return out;
}

const ROOT_FOLDER_ORDER: Record<string, number> = {
  'Audio Effects': 1,
  'Audio Transitions': 2,
  'Video Effects': 3,
  'Video Transitions': 4,
};

export function buildCatalogFolderTree(entries: CatalogEffectEntry[]): CatalogFolderNode[] {
  const roots = new Map<string, CatalogFolderNode>();

  const ensureChild = (
    parentMap: Map<string, CatalogFolderNode>,
    name: string,
    fullPath: string,
  ): CatalogFolderNode => {
    let existing = parentMap.get(name);
    if (!existing) {
      existing = {
        id: fullPath,
        name,
        path: fullPath,
        totalCount: 0,
        children: [],
        entries: [],
      };
      parentMap.set(name, existing);
    }
    return existing;
  };

  // Track nested child maps efficiently in O(N * depth)
  const childMaps = new WeakMap<CatalogFolderNode, Map<string, CatalogFolderNode>>();

  for (const entry of entries) {
    const parts = entry.folderPath.length > 0 ? entry.folderPath : ['Outros'];
    let currentMap = roots;
    let currentNode: CatalogFolderNode | null = null;
    let accumPath = '';

    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      accumPath = accumPath ? `${accumPath}/${seg}` : seg;
      const node = ensureChild(currentMap, seg, accumPath);
      node.totalCount++;
      currentNode = node;
      let nextMap = childMaps.get(node);
      if (!nextMap) {
        nextMap = new Map<string, CatalogFolderNode>();
        childMaps.set(node, nextMap);
      }
      currentMap = nextMap;
    }

    if (currentNode) {
      currentNode.entries.push(entry);
    }
  }

  const finalize = (map: Map<string, CatalogFolderNode>, isRoot: boolean): CatalogFolderNode[] => {
    const arr = Array.from(map.values());
    arr.sort((a, b) => {
      if (isRoot) {
        const oa = ROOT_FOLDER_ORDER[a.name] ?? 99;
        const ob = ROOT_FOLDER_ORDER[b.name] ?? 99;
        if (oa !== ob) return oa - ob;
      }
      return a.name.localeCompare(b.name);
    });
    for (const node of arr) {
      node.entries.sort((a, b) => a.name.localeCompare(b.name));
      const subMap = childMaps.get(node);
      if (subMap && subMap.size > 0) {
        node.children = finalize(subMap, false);
      }
    }
    return arr;
  };

  return finalize(roots, true);
}

/**
 * Detects Premiere `.prfpset` transition presets carrying saved parameters.
 * Premiere's ExtendScript/UXP API inserts transitions by name but cannot apply
 * saved `.prfpset` transition direction or custom parameter values.
 */
export function isTransitionPresetWithParams(
  preset: Pick<EffectStackPreset, 'source' | 'components'>,
): boolean {
  if (preset.source !== 'prfpset') return false;
  return preset.components.some((comp) => {
    const isTransition =
      comp.effectKind === 'videoTransition' || comp.effectKind === 'audioTransition';
    if (!isTransition) return false;
    if (comp.hasArbitraryData) return true;
    return comp.params.some(
      (p) =>
        p.kind === 'opaque' ||
        (p.value !== null && p.value !== undefined) ||
        (p.kind === 'color' && Array.isArray(p.colorValue)) ||
        (Boolean(p.isTimeVarying) && Array.isArray(p.keyframes) && p.keyframes.length > 0),
    );
  });
}
