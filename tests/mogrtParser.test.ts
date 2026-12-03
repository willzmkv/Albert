import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import JSZip from 'jszip';
import { MogrtControlType } from '../src/shared/types';
import { extractMogrtThumbnails, parseMogrtBuffer } from '../src/node/mogrtParser';

async function createSampleMogrtBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  const definition = {
    capsuleID: '11111111-2222-3333-4444-555555555555',
    capsuleName: 'Kinetic Title',
    capsuleNameLocalized: { strDB: [{ localeString: 'en_US', str: 'Kinetic Title' }] },
    usedFonts: ['Montserrat-Bold'],
    sourceInfoLocalized: {
      en_US: {
        duration: { scale: 30, value: 90 },
        framerate: { ticksperframe: 8467200000 },
        framesize: { size: { x: 1920, y: 1080 } },
        hasaudio: true,
      },
    },
    clientControls: [
      {
        id: 'g1',
        type: 10,
        uiName: { strDB: [{ localeString: 'en_US', str: 'Text Group' }] },
        children: ['c1'],
      },
      {
        id: 'c1',
        type: 6,
        uiName: { strDB: [{ localeString: 'en_US', str: 'Headline' }] },
        value: { strDB: [{ localeString: 'en_US', str: 'HELLO' }] },
        fonteditinfo: {
          capPropFontEdit: true,
          capPropFontSizeEdit: true,
          capPropFontFauxStyleEdit: true,
          fontEditValue: 'Montserrat-Bold',
          fontSizeEditValue: 72,
          fontFSBoldValue: false,
          fontFSItalicValue: false,
          fontFSAllCapsValue: true,
          fontFSSmallCapsValue: false,
        },
      },
      {
        id: 'c2',
        type: 2,
        uiName: { strDB: [{ localeString: 'en_US', str: 'Duration' }] },
        value: 3,
        min: 0.5,
        max: 10,
      },
      {
        id: 'c3',
        type: 4,
        uiName: { strDB: [{ localeString: 'en_US', str: 'Accent Color' }] },
        value: [255, 51, 102, 204],
      },
      {
        id: 'c4',
        type: 13,
        uiName: { strDB: [{ localeString: 'en_US', str: 'Direction' }] },
        value: 0,
        items: [{ strDB: [{ localeString: 'en_US', str: 'Left' }] }, { strDB: [{ localeString: 'en_US', str: 'Right' }] }],
      },
    ],
  };

  zip.file('definition.json', JSON.stringify(definition));
  zip.file('thumb.png', Buffer.from([137, 80, 78, 71]));
  zip.file('thumb.mp4', Buffer.from([0, 0, 0, 24]));
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('mogrtParser', () => {
  it('parses synthetic .mogrt definition.json and extracts control metadata', async () => {
    const buf = await createSampleMogrtBuffer();
    const def = await parseMogrtBuffer(buf, 'D:\\Test\\Kinetic Title.mogrt');

    expect(def.capsuleId).toBe('11111111-2222-3333-4444-555555555555');
    expect(def.capsuleName).toBe('Kinetic Title');
    expect(def.width).toBe(1920);
    expect(def.height).toBe(1080);
    expect(def.durationSeconds).toBeCloseTo(3, 2);
    expect(def.hasAudio).toBe(true);
    expect(def.hasThumbPng).toBe(true);
    expect(def.hasThumbMp4).toBe(true);
    expect(def.usedFonts).toEqual(['Montserrat-Bold']);

    expect(def.controls).toHaveLength(5);
    expect(def.controls[0]).toMatchObject({ type: MogrtControlType.Group, name: 'Text Group', childrenIds: ['c1'] });
    expect(def.controls[1]).toMatchObject({ type: MogrtControlType.Text, name: 'Headline', canEditFont: true });
    expect(def.controls[2]).toMatchObject({ type: MogrtControlType.Slider, name: 'Duration', isDuration: true, sliderMin: 0.5, sliderMax: 10 });
    expect(def.controls[4]).toMatchObject({ type: MogrtControlType.Dropdown, name: 'Direction', options: ['Left', 'Right'] });

    const thumbs = await extractMogrtThumbnails(buf);
    expect(thumbs.thumbPng).toEqual(Buffer.from([137, 80, 78, 71]));
    expect(thumbs.thumbMp4).toEqual(Buffer.from([0, 0, 0, 24]));
  });

  it('throws clear error when definition.json is missing', async () => {
    const zip = new JSZip();
    zip.file('other.txt', 'hello');
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    await expect(parseMogrtBuffer(buf, 'broken.mogrt')).rejects.toThrow(/definition\.json/i);
  });

  it('parses a real Adobe Premiere .mogrt on disk when present', async () => {
    const realPath = 'C:\\Users\\dejot\\AppData\\Roaming\\Adobe\\Common\\Motion Graphics Templates\\(a) - Insert Sites.mogrt';
    if (!fs.existsSync(realPath)) return;
    const buf = fs.readFileSync(realPath);
    const def = await parseMogrtBuffer(buf, realPath);
    expect(def.capsuleName).toBe('(a) - Insert Sites');
    expect(def.width).toBe(3840);
    expect(def.height).toBe(2160);
    expect(def.controls.length).toBeGreaterThan(0);
    expect(def.hasThumbPng).toBe(true);
    expect(def.hasThumbMp4).toBe(true);
  });
});
