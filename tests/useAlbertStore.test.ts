import { describe, expect, it } from 'vitest';
import { MogrtControlType, type MogrtDefinition, type RawSelectionState } from '../src/shared/types';
import { buildEnrichedPropertyTree } from '../src/client/state/selectionEnricher';

describe('selectionEnricher', () => {
  it('enriches raw MGT properties with cached definition.json groups, slider bounds, dropdown options, and duration', () => {
    const def: MogrtDefinition = {
      key: 'cap-hero',
      capsuleId: 'cap-hero',
      capsuleName: 'Hero Title',
      sourcePath: 'D:\\MH_Export_mogrt\\Hero Title.mogrt',
      width: 1920,
      height: 1080,
      durationSeconds: 4,
      frameRate: 30,
      hasAudio: false,
      usedFonts: ['Montserrat'],
      hasThumbPng: true,
      hasThumbMp4: true,
      controls: [
        {
          id: 'g1',
          index: 0,
          type: MogrtControlType.Group,
          name: 'Typography',
          defaultValue: null,
          childrenIds: ['t1'],
        },
        {
          id: 't1',
          index: 1,
          type: MogrtControlType.Text,
          name: 'Headline',
          defaultValue: { text: 'DEFAULT' },
          canEditFont: true,
          canEditFontSize: true,
          canEditFontStyle: true,
        },
        {
          id: 's1',
          index: 2,
          type: MogrtControlType.Slider,
          name: 'Speed',
          defaultValue: 50,
          sliderMin: 0,
          sliderMax: 200,
        },
        {
          id: 'c1',
          index: 3,
          type: MogrtControlType.Color,
          name: 'Accent',
          defaultValue: [1, 0, 0],
        },
        {
          id: 'd1',
          index: 4,
          type: MogrtControlType.Dropdown,
          name: 'Align',
          defaultValue: 1,
          options: ['Left', 'Center', 'Right'],
        },
      ],
    };

    const raw: RawSelectionState = {
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 1,
      truncatedCount: 0,
      editableClips: [
        {
          clipNodeId: 'clip-1',
          clipName: 'Hero Title',
          mediaPath: 'C:\\Temp\\Hero Title.aegraphic',
          projectItemName: 'Hero Title.aegraphic',
          startSeconds: 0,
          endSeconds: 4,
          durationSeconds: 4,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Typography', value: null, isColor: false, isTextJson: false },
            {
              index: 1,
              displayName: 'Headline',
              value: JSON.stringify({
                textEditValue: 'CUSTOM TEXT',
                fonteditinfo: {
                  capPropFontEdit: true,
                  capPropFontSizeEdit: true,
                  capPropFontFauxStyleEdit: true,
                  fontEditValue: 'Inter',
                  fontSizeEditValue: 72,
                  fontFSBoldValue: true,
                  fontFSItalicValue: false,
                  fontFSAllCapsValue: false,
                  fontFSSmallCapsValue: false,
                },
              }),
              isColor: false,
              isTextJson: true,
            },
            { index: 2, displayName: 'Speed', value: 125, isColor: false, isTextJson: false },
            {
              index: 3,
              displayName: 'Accent',
              value: 0,
              colorValue: [255, 0, 128, 255],
              isColor: true,
              isTextJson: false,
            },
            { index: 4, displayName: 'Align', value: 1, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => def);
    expect(tree).toHaveLength(1); // Group Typography + ungrouped params inside root sections
    expect(tree[0].name).toBe('Template Controls');
    const group = tree[0].children.find((n) => n.kind === 'group' && n.name === 'Typography');
    expect(group).toBeTruthy();
    expect(group!.children[0].controlType).toBe(MogrtControlType.Text);
    expect((group!.children[0].value as { text: string }).text).toBe('CUSTOM TEXT');

    const speed = tree[0].children.find((n) => n.name === 'Speed')!;
    expect(speed.sliderMin).toBe(0);
    expect(speed.sliderMax).toBe(200);
    expect(speed.value).toBe(125);

    const align = tree[0].children.find((n) => n.name === 'Align')!;
    expect(align.options).toEqual(['Left', 'Center', 'Right']);
    expect(align.value).toBe(2); // 0-based 1 -> 1-based 2
  });

  it('computes intersection across multiple selected MOGRTs without definition cache fallback', () => {
    const raw: RawSelectionState = {
      hasSequence: true,
      sequenceId: 'seq-1',
      sequenceName: 'Main',
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 2,
      truncatedCount: 0,
      editableClips: [
        {
          clipNodeId: 'c1',
          clipName: 'A',
          mediaPath: 'A.aegraphic',
          projectItemName: 'A',
          startSeconds: 0,
          endSeconds: 3,
          durationSeconds: 3,
          trackIndex: 0,
          clipIndex: 0,
          params: [
            { index: 0, displayName: 'Opacity', value: 80, isColor: false, isTextJson: false },
            { index: 1, displayName: 'OnlyA', value: 1, isColor: false, isTextJson: false },
          ],
        },
        {
          clipNodeId: 'c2',
          clipName: 'B',
          mediaPath: 'B.aegraphic',
          projectItemName: 'B',
          startSeconds: 4,
          endSeconds: 7,
          durationSeconds: 3,
          trackIndex: 0,
          clipIndex: 1,
          params: [
            { index: 0, displayName: 'Opacity', value: 80, isColor: false, isTextJson: false },
            { index: 1, displayName: 'OnlyB', value: 2, isColor: false, isTextJson: false },
          ],
        },
      ],
    };

    const tree = buildEnrichedPropertyTree(raw, () => null);
    expect(tree[0].children.map((n) => n.name)).toEqual(['Opacity']);
  });
});
