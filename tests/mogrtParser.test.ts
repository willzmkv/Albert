import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import JSZip from 'jszip';
import { MogrtControlType } from '../src/shared/types';
import {
  extractMogrtThumbnails,
  parseAegraphicBuffer,
  parseMogrtBuffer,
} from '../src/node/mogrtParser';

function makeChunk(tag: string, payload: Buffer): Buffer {
  const hdr = Buffer.alloc(8);
  hdr.write(tag, 0, 4, 'ascii');
  hdr.writeUInt32BE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([hdr, payload, pad]);
}

function makeList(listType: string, children: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from(listType, 'ascii'), ...children]);
  return makeChunk('LIST', body);
}

function makeSyntheticAepBuffer(): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n, 0);
    return b;
  };
  const f64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(n, 0);
    return b;
  };

  const c1 = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Badge do Membro', 'utf8')), makeChunk('Utf8', Buffer.from('en_US', 'utf8'))])]),
    makeList('CapS', [makeList('CapL', [makeChunk('Utf8', Buffer.from('Badge do Membro', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('ctrl-badge', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Dropdown)),
    makeChunk('CVal', u32(3)),
    makeChunk('CDef', u32(3)),
    makeList('StVc', [
      makeList('StVS', [
        makeChunk('Utf8', Buffer.from('Novo membro', 'utf8')),
        makeChunk('Utf8', Buffer.from('1 mês', 'utf8')),
        makeChunk('Utf8', Buffer.from('2 meses', 'utf8')),
      ]),
    ]),
  ]);

  const c2 = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Fonte Maxima', 'utf8')), makeChunk('Utf8', Buffer.from('en_US', 'utf8'))])]),
    makeList('CapS', [makeList('CapL', [makeChunk('Utf8', Buffer.from('Fonte Maxima', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('ctrl-slider', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Slider)),
    makeChunk('CVal', f64(72)),
    makeChunk('CDef', f64(72)),
    makeChunk('Smin', f64(12)),
    makeChunk('Smax', f64(140)),
  ]);

  const cif3 = makeList('CIF3', [c1, c2]);
  return makeList('Egg!', [cif3]);
}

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

  it('parses real Adobe menucontent dropdowns and 0..1 RGBA colors in definition.json', async () => {
    const zip = new JSZip();
    const defJson = {
      capsuleID: 'e62dea56-5381-42ee-8a79-a519f6f4acea',
      capsuleName: 'Pergunta de Membro - Diolinux',
      clientControls: [
        {
          id: 'badge-1',
          type: 13,
          uiName: { strDB: [{ localeString: 'en_US', str: 'Badge do Membro' }] },
          value: 4,
          menucontent: [
            { strDB: [{ localeString: 'en_US', str: 'Novo membro' }] },
            { strDB: [{ localeString: 'en_US', str: '1 mês' }] },
            { strDB: [{ localeString: 'en_US', str: '2 meses' }] },
            { strDB: [{ localeString: 'en_US', str: '6 meses' }] },
          ],
        },
        {
          id: 'color-1',
          type: 4,
          uiName: { strDB: [{ localeString: 'en_US', str: 'Cor Inicio' }] },
          value: [0.12, 0.56, 1, 1],
        },
      ],
    };
    zip.file('definition.json', JSON.stringify(defJson));
    const buf = await zip.generateAsync({ type: 'nodebuffer' });

    const def = await parseMogrtBuffer(buf, 'G:\\MOGRT\\Pergunta de Membro - Diolinux.mogrt');
    expect(def.schemaVersion).toBe(2);
    expect(def.controls[0]).toMatchObject({
      type: MogrtControlType.Dropdown,
      name: 'Badge do Membro',
      defaultValue: 4,
      options: ['Novo membro', '1 mês', '2 meses', '6 meses'],
    });
    expect(def.controls[1].defaultValue).toEqual([0.12, 0.56, 1]);
  });

  it('extracts dropdown options and slider bounds directly from .aegraphic RIFX .aep fallback', async () => {
    const aeZip = new JSZip();
    aeZip.file('Template.aep', makeSyntheticAepBuffer());
    const aeBuf = await aeZip.generateAsync({ type: 'nodebuffer' });

    const def = await parseAegraphicBuffer(
      aeBuf,
      'D:\\Proj\\Motion Graphics Template Media\\e62dea56-5381-42ee-8a79-a519f6f4acea\\Pergunta de Membro - Diolinux.aegraphic',
    );
    expect(def.capsuleId).toBe('e62dea56-5381-42ee-8a79-a519f6f4acea');
    expect(def.capsuleName).toBe('Pergunta de Membro - Diolinux');
    expect(def.controls).toHaveLength(2);
    expect(def.controls[0]).toMatchObject({
      type: MogrtControlType.Dropdown,
      name: 'Badge do Membro',
      defaultValue: 3,
      options: ['Novo membro', '1 mês', '2 meses'],
    });
    expect(def.controls[1]).toMatchObject({
      type: MogrtControlType.Slider,
      name: 'Fonte Maxima',
      sliderMin: 12,
      sliderMax: 140,
      defaultValue: 72,
    });
  });

  it('extracts all 8 Badge do Membro dropdown options from real Diolinux MOGRT and its .aegraphic when present', async () => {
    const realPath = 'G:\\(a)Premiere - MOGRT - Organizados (06-04)\\MOGRT\\YouTube Comments\\Pergunta de Membro - Diolinux.mogrt';
    if (!fs.existsSync(realPath)) return;
    const buf = fs.readFileSync(realPath);
    const def = await parseMogrtBuffer(buf, realPath);
    const badge = def.controls.find((c) => c.name === 'Badge do Membro');
    expect(badge?.type).toBe(MogrtControlType.Dropdown);
    expect(badge?.options).toEqual([
      'Novo membro',
      '1 mês',
      '2 meses',
      '6 meses',
      '12 meses',
      '24 meses',
      '36 meses',
      '48 meses',
    ]);

    const outerZip = await JSZip.loadAsync(buf);
    const innerAeBuf = await outerZip.file('project.aegraphic')!.async('nodebuffer');
    const aeDef = await parseAegraphicBuffer(
      innerAeBuf,
      'D:\\Proj\\Motion Graphics Template Media\\e62dea56-5381-42ee-8a79-a519f6f4acea\\Pergunta de Membro - Diolinux.aegraphic',
    );
    const aeBadge = aeDef.controls.find((c) => c.name === 'Badge do Membro');
    expect(aeBadge?.options).toEqual(badge?.options);

    const shortcutPath = 'G:\\(a)Premiere - MOGRT - Organizados (06-04)\\MOGRT\\Diolinux\\shortcut 2 keys.mogrt';
    if (fs.existsSync(shortcutPath)) {
      const sBuf = fs.readFileSync(shortcutPath);
      const sDef = await parseMogrtBuffer(sBuf, shortcutPath);
      const t2 = sDef.controls.find((c) => c.name === 'Tipo Tecla 2');
      expect(t2?.options).toHaveLength(9);
      expect(t2?.defaultValue).toBe(9);
      const sOuter = await JSZip.loadAsync(sBuf);
      const sAe = await parseAegraphicBuffer(
        await sOuter.file('project.aegraphic')!.async('nodebuffer'),
        'shortcut 2 keys.aegraphic',
      );
      expect(sAe.controls.find((c) => c.name === 'Tipo Tecla 2')?.options).toEqual(t2?.options);
    }
  });
});
