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

const tray = (i, name, folder) => ({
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
  clips: [{ clipName: name, kind: 'video', isAudio: false, effects: [] }],
});

const tool = (toolId, label, icon) => ({ label, iconType: 'lucide', iconValue: icon, action: { kind: 'tool', toolId } });
const valetButtons = [
  ['fill-frame', 'Fill', 'Maximize'], ['anchor-center', 'Anchor', 'Crosshair'], ['flip', 'Flip', 'FlipHorizontal'], ['marker', 'Marker', 'Flag'],
  ['nest', 'Nest', 'Layers'], ['close-gaps', 'Close Gaps', 'AlignHorizontalJustifyCenter'], ['new-seq', 'New Sequence', 'Film'], ['stagger-clips', 'Stagger', 'Rows'],
  ['adj-layer', 'Adjustment', 'Sliders'], ['solid', 'Solid', 'Square'],
].map(([id, label, icon], i) => ({ id: `vb-${i}`, order: i, normal: tool(id, label, icon) }));

export const FIXTURE_STATE = {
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
