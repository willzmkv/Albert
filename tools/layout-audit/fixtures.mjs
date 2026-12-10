// Fixture state the audit seeds into the store so every panel has realistic content to lay out.
const TPS = 254016000000;
const kf = (frame, value) => ({ ticks: String(Math.round((TPS / 30) * frame)), offsetRatio: frame / 90, relSeconds: frame / 30, value, interp: 0 });

const asset = (i, kind, name, rel) => ({
  id: `a${i}`,
  name,
  fileName: `${name}.${kind === 'mogrt' ? 'mogrt' : kind === 'audio' ? 'wav' : 'mp4'}`,
  ext: kind === 'mogrt' ? '.mogrt' : kind === 'audio' ? '.wav' : '.mp4',
  kind,
  path: `C:\\Library\\${rel}\\${name}.${kind}`,
  rootId: 'root1',
  folderPath: `C:\\Library\\${rel}`,
  relativeFolder: rel,
  sizeBytes: 1000 + i,
  mtimeMs: 1700000000000 + i,
  durationSeconds: 3 + (i % 5),
});

const items = [
  asset(1, 'mogrt', 'Lower Third Modern Name Plate Extra Long Title', 'Titles'),
  asset(2, 'mogrt', 'Glitch Transition 01', 'Transitions'),
  asset(3, 'video', 'Light Leak 12', 'Overlays'),
  asset(4, 'audio', 'Whoosh Fast Impact', 'SFX'),
  asset(5, 'mogrt', 'Zoom Punch', 'Transitions'),
  asset(6, 'image', 'Grain Texture', 'Overlays'),
  asset(7, 'video', 'Film Burn Edge Overlay Long Name Here', 'Overlays'),
  asset(8, 'audio', 'Riser Cinematic 8s', 'SFX'),
];

const tree = [
  {
    id: 'root1',
    name: 'Library',
    path: 'C:\\Library',
    rootId: 'root1',
    totalCount: 8,
    directCount: 0,
    children: ['Titles', 'Transitions', 'Overlays', 'SFX'].map((n) => ({ id: `f-${n}`, name: n, path: `C:\\Library\\${n}`, rootId: 'root1', totalCount: 2, directCount: 2, children: [] })),
  },
];

const prop = (paramIndex, displayName, kind, value, extra = {}) => ({ paramIndex, displayName, kind, value, isTimeVarying: false, keyCount: 0, ...extra });

const clipEffectsState = {
  hasSequence: true,
  clipNodeId: 'clip-1',
  clipName: 'Interview Camera A Long Clip Name.mp4',
  trackLabel: 'V1',
  mediaType: 'video',
  durationSeconds: 3,
  fps: 30,
  playheadRatio: 0.4,
  playheadSequenceTimecode: '00:00:01:12',
  sequenceWidth: 1920,
  sequenceHeight: 1080,
  components: [
    {
      componentIndex: 0,
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      mediaType: 'video',
      isIntrinsic: true,
      properties: [
        prop(0, 'Position', 'point2d', [0.5, 0.5]),
        prop(1, 'Scale', 'number', 100, { minValue: 0, maxValue: 10000 }),
        prop(4, 'Rotation', 'number', 0),
      ],
    },
    {
      componentIndex: 1,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        prop(1, 'Position', 'point2d', [0.5, 0.5]),
        prop(3, 'Scale Height', 'number', 120, { isTimeVarying: true, keyCount: 3, keyframes: [kf(0, 90), kf(30, 100), kf(90, 160)] }),
        prop(7, 'Rotation', 'number', 12.5),
        prop(8, 'Opacity', 'number', 80, { minValue: 0, maxValue: 100 }),
      ],
    },
    {
      componentIndex: 2,
      displayName: 'Gaussian Blur',
      matchName: 'AE.ADBE Gaussian Blur 2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        prop(0, 'Blurriness', 'number', 24, { minValue: 0, maxValue: 500 }),
        prop(1, 'Blur Dimensions', 'number', 0),
        prop(2, 'Repeat Edge Pixels', 'boolean', true),
      ],
    },
    {
      componentIndex: 3,
      displayName: 'Fill',
      matchName: 'AE.ADBE Fill',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        prop(0, 'Color', 'color', null, { colorValue: [255, 255, 80, 40] }),
        prop(1, 'Feather', 'number', 0),
      ],
    },
  ],
};

const previewFrame = (hue) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='96' height='54'><rect width='96' height='54' fill='hsl(${hue},60%,40%)'/></svg>`)}`;
const tray = (i, name, folder) => ({
  preview: { fps: 8, frames: [previewFrame(i * 40), previewFrame(i * 40 + 30), previewFrame(i * 40 + 60)] },
  id: `tray-${i}`,
  name,
  folder,
  host: 'premiere',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  totalDurationTicks: String(TPS * 2),
  videoClipCount: 2,
  audioClipCount: 1,
  savedStartTicks: '0',
  defaultInsertOptions: { action: 'insert' },
  clips: [
    {
      id: `clip-${i}`,
      clipName: name,
      kind: 'video',
      isAudio: false,
      effects: [
        { effectName: 'Motion', matchName: 'AE.ADBE Motion', properties: [] },
        { effectName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', properties: [] },
        { effectName: 'Drop Shadow With A Fairly Long Effect Name', matchName: 'AE.ADBE Drop Shadow', properties: [] },
      ],
    },
  ],
});

const tool = (toolId, label, icon) => ({ label, iconType: 'lucide', iconValue: icon, action: { kind: 'tool', toolId } });
const valetButtons = [
  ['fill-frame', 'Fill', 'Maximize'], ['anchor-center', 'Anchor', 'Crosshair'], ['flip', 'Flip', 'FlipHorizontal'], ['marker', 'Marker', 'Flag'],
  ['nest', 'Nest', 'Layers'], ['close-gaps', 'Close Gaps', 'AlignHorizontalJustifyCenter'], ['new-seq', 'New Sequence', 'Film'], ['stagger-clips', 'Stagger', 'Rows'],
  ['adj-layer', 'Adjustment', 'Sliders'], ['solid', 'Solid', 'Square'],
].map(([id, label, icon], i) => ({ id: `vb-${i}`, order: i, normal: tool(id, label, icon) }));

const plateComp = (displayName, matchName, params = 3) => ({
  displayName,
  matchName,
  mediaType: 'video',
  anchorType: 1,
  params: Array.from({ length: params }, (_, i) => ({ paramIndex: i, displayName: `P${i}`, kind: 'number', value: i, isTimeVarying: false })),
});
const plate = (id, name, folder, comps) => ({ id, name, folderPath: folder, source: 'albert', createdAt: '2026-01-01T00:00:00.000Z', components: comps });

export const FIXTURE_STATE = {
  albertEffectPresets: [
    plate('pl1', 'Fundo Insert', 'Plates', [plateComp('Motion', 'AE.ADBE Motion'), plateComp('Gaussian Blur', 'AE.ADBE Gaussian Blur 2', 2), plateComp('Drop Shadow', 'AE.ADBE Drop Shadow', 5)]),
    plate('pl2', 'Insert vídeo com um nome bem comprido para testar', 'Plates', [plateComp('Rounded Crop', 'x'), plateComp('Drop Shadow', 'AE.ADBE Drop Shadow', 5)]),
    plate('pl3', 'Glow Suave', 'Brilhos e Luzes', [plateComp('S_Glow', 'S_Glow', 8)]),
  ],
  inPremiere: true,
  tree,
  items,
  filteredItems: items,
  selectedFolderPath: null,
  searchQuery: '',
  kindFilter: 'all',
  favoritesOnly: false,
  clipEffectsState,
  selectedTransformByClip: { 'clip-1': 1 },
  effectsCatalog: {
    videoEffects: ['Gaussian Blur', 'Lumetri Color', 'Mirror', 'Transform', 'Fill', 'Directional Blur'],
    audioEffects: ['Reverb', 'Parametric EQ'],
    videoTransitions: ['Cross Dissolve', 'Dip to Black', 'Push'],
    audioTransitions: ['Constant Power'],
  },
  traysItems: [tray(1, 'Zoom Punch', 'Geral'), tray(2, 'Whip Pan With A Very Long Tray Name', 'Geral')],
  valetProfiles: [{ id: 'default', name: 'Default', host: 'premiere', columns: 4, buttons: valetButtons, updatedAt: '2026-01-01T00:00:00.000Z' }],
  activeValetProfileId: 'default',
  errorMessage: null,
  statusMessage: null,
};

const note = (file, title) => ({
  file,
  title,
  mtimeMs: 1,
  sizeBytes: 100,
  preview: `Preview of ${title}`,
  todoOpenCount: 1,
  todoDoneCount: 1,
  tasks: [{ line: 2, checked: false, text: 'Cut the intro' }],
  links: [],
});

export const FOLIO_STATE = {
  folioScope: 'general',
  folioUnsavedProject: false,
  folioNotebookDir: 'C:/Folio',
  folioNotes: [note('Roteiro.md', 'Roteiro da entrevista com título comprido'), note('Ideias.md', 'Ideias')],
  folioActiveNote: {
    ...note('Roteiro.md', 'Roteiro'),
    dir: 'C:/Folio',
    markdown: ['# Roteiro da entrevista', '', '- [ ] Cortar a introdução', '- [x] Revisar áudio', '', 'Texto livre com um parágrafo bem comprido para testar a quebra de linha no editor em painéis estreitos.', ''].join(String.fromCharCode(10)),
  },
};

const node = (id, name, controlType, value, extra = {}) => ({ id, name, kind: 'property', controlType, value, defaultValue: value, children: [], ...extra });

export const EDIT_STATE = {
  activeTemplateKey: 'tpl-1',
  selectionRaw: {
    hasSequence: true,
    sequenceId: 'seq-1',
    sequenceName: 'Main',
    sequenceWidth: 1920,
    sequenceHeight: 1080,
    frameRate: 30,
    totalSelectedClips: 1,
    truncatedCount: 0,
    editableClips: [
      { clipNodeId: 'm1', clipName: 'Lower Third Modern Name Plate Extra Long Title', mediaPath: 'C:/x.mogrt', projectItemName: 'Lower Third', startSeconds: 0, endSeconds: 5, durationSeconds: 5, trackIndex: 0, clipIndex: 0, params: [] },
    ],
  },
  propertyTree: [
    {
      id: 'sec1',
      name: 'Lower Third Controls',
      kind: 'section',
      children: [
        node('p-text', 'Name Line', 6, { text: 'Maria Fernanda Albuquerque de Souza', variant: 'normal', canEditFont: false }),
        node('p-slider', 'Bar Width', 2, 640, { sliderMin: 0, sliderMax: 1920 }),
        node('p-angle', 'Rotation Of The Accent Shape', 3, 15),
        node('p-color', 'Accent Color', 4, [0.2, 0.5, 1]),
        node('p-check', 'Show Background Plate', 1, true),
        node('p-drop', 'Animation Style With A Long Label', 13, 'Slide', { options: ['Slide', 'Fade', 'Pop', 'Typewriter Extended Option'] }),
        node('p-point', 'Position Offset', 5, [0.5, 0.5]),
      ],
    },
  ],
  presets: [{ id: 'pr1', name: 'My preset', templateKey: 'tpl-1', createdAt: '2026-01-01', valuesByParamName: {} }],
  palettes: [{ id: 'pa1', name: 'Brand', colors: [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0]] }],
};
