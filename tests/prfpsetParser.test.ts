import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodePrfpsetBuffer,
  discoverPremierePresetFiles,
  loadAllPremierePresets,
  loadPremierePresetFileStrict,
  parsePrfpsetXml,
  parsePrfpsetXmlStrict,
} from '../src/node/prfpsetParser';

const SAMPLE_PRPSET_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <Tree ObjectID="1" ClassID="177f2841-dd5b-43bd-9d9a-79e231bd47dd" Version="1">
    <RootBin ObjectRef="2"/>
  </Tree>
  <BinTreeItem ObjectID="2" ClassID="5e0f46fa-384f-4c09-bc53-0b8e2b7005b5" Version="4">
    <TreeItemBase Version="4"><Name>Root</Name></TreeItemBase>
    <Items Version="1"><Item Index="0" ObjectRef="3"/></Items>
  </BinTreeItem>
  <BinTreeItem ObjectID="3" ClassID="5e0f46fa-384f-4c09-bc53-0b8e2b7005b5" Version="4">
    <TreeItemBase Version="4"><Name>My Stack Pack</Name></TreeItemBase>
    <Items Version="1"><Item Index="0" ObjectRef="7"/></Items>
  </BinTreeItem>
  <TreeItem ObjectID="7" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name>Glow + Zoom Stack</Name>
      <Data ObjectRef="8"/>
    </TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="8" ClassID="e56c9ba0-91cb-4f21-9174-c1b52448c6c9" Version="2">
    <FilterPresets Version="1">
      <FilterPreset Index="0" ObjectRef="9"/>
      <FilterPreset Index="1" ObjectRef="20"/>
    </FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="9" ClassID="ee52a7d2-069e-47f7-aa30-e3e3286b65a3" Version="3">
    <Component ObjectRef="10"/>
    <FilterMatchName>AE.ADBE Geometry2</FilterMatchName>
    <AnchorInPoint>0</AnchorInPoint>
    <AnchorOutPoint>254016000000</AnchorOutPoint>
    <Type>1</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="10" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">
    <Component Version="7">
      <DisplayName>Transform</DisplayName>
      <Params Version="1">
        <Param Index="0" ObjectRef="11"/>
        <Param Index="1" ObjectRef="12"/>
        <Param Index="2" ObjectRef="13"/>
      </Params>
    </Component>
    <MatchName>AE.ADBE Geometry2</MatchName>
  </VideoFilterComponent>
  <PointComponentParam ObjectID="11" ClassID="ca81d347-309b-44d2-acc7-1c572efb973c" Version="4">
    <Name>Position</Name>
    <ParameterControlType>6</ParameterControlType>
    <IsTimeVarying>true</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.5:0.5,0,0</StartKeyframe>
    <Keyframes>0,0.5:0.5,5,0,0;254016000000,0.5:0.65,5,0,0;</Keyframes>
  </PointComponentParam>
  <VideoComponentParam ObjectID="12" ClassID="fe47129e-6c94-4fc0-95d5-c056a517aaf3" Version="10">
    <Name>Scale Height</Name>
    <ParameterControlType>2</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,125.5,0</StartKeyframe>
  </VideoComponentParam>
  <VideoComponentParam ObjectID="13" ClassID="0fde4e9f-f895-4ba3-b0fe-9a6feafda583" Version="10">
    <Name>Tint Color</Name>
    <ParameterControlType>5</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,18374704072126107648,0</StartKeyframe>
  </VideoComponentParam>
  <FilterPreset ObjectID="20" ClassID="ee52a7d2-069e-47f7-aa30-e3e3286b65a3" Version="3">
    <Component ObjectRef="21"/>
    <FilterMatchName>AE.S_Glow</FilterMatchName>
    <AnchorInPoint>0</AnchorInPoint>
    <AnchorOutPoint>0</AnchorOutPoint>
    <Type>1</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="21" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">
    <Component Version="7">
      <DisplayName>S_Glow</DisplayName>
      <Params Version="1"><Param Index="0" ObjectRef="22"/></Params>
    </Component>
    <MatchName>AE.S_Glow</MatchName>
  </VideoFilterComponent>
  <VideoComponentParam ObjectID="22" ClassID="cc12343e-f113-4d3b-ae05-b287db77d461" Version="10">
    <Name>Invert</Name>
    <ParameterControlType>4</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,true,0</StartKeyframe>
  </VideoComponentParam>
</PremiereData>`;

describe('prfpsetParser', () => {
  it('parses multi-effect preset stacks, params, colors, points, and keyframes from Premiere XML', () => {
    const presets = parsePrfpsetXml(SAMPLE_PRPSET_XML, 'sample.prfpset');
    expect(presets).toHaveLength(1);
    const p = presets[0];
    expect(p.name).toBe('Glow + Zoom Stack');
    expect(p.folderPath).toBe('My Stack Pack');
    expect(p.source).toBe('prfpset');
    expect(p.components).toHaveLength(2);

    const tr = p.components[0];
    expect(tr.displayName).toBe('Transform');
    expect(tr.matchName).toBe('AE.ADBE Geometry2');
    expect(tr.params[0].kind).toBe('point2d');
    expect(tr.params[0].value).toEqual([0.5, 0.5]);
    expect(tr.params[0].keyframes).toHaveLength(2);
    expect(tr.params[0].keyframes![1].offsetRatio).toBe(1);
    expect(tr.params[0].keyframes![1].value).toEqual([0.5, 0.65]);

    expect(tr.params[1].kind).toBe('number');
    expect(tr.params[1].value).toBe(125.5);

    expect(tr.params[2].kind).toBe('color');
    expect(tr.params[2].colorValue).toEqual([255, 16, 16, 16]);

    const glow = p.components[1];
    expect(glow.displayName).toBe('S_Glow');
    expect(glow.params[0].kind).toBe('boolean');
    expect(glow.params[0].value).toBe(true);
  });

  it('loads real user Effect Presets and Custom Items.prfpset when installed', () => {
    const files = discoverPremierePresetFiles();
    if (files.length === 0) return;
    const xml = fs.readFileSync(files[0], 'utf8');
    const presets = parsePrfpsetXml(xml, files[0]);
    expect(presets.length).toBeGreaterThan(50);
    expect(presets.some((p) => p.components.length > 1)).toBe(true);

    const geomPresets = presets.flatMap((p) =>
      p.components.filter((c) => c.matchName === 'AE.ADBE Geometry2'),
    );
    if (geomPresets.length > 0) {
      expect(
        geomPresets.every((c) => c.params.some((param) => param.displayName === 'Uniform Scale')),
      ).toBe(true);
    }
    const shaker = presets.find((p) => p.name === 'Zoom in shaker 7:7');
    if (shaker) {
      const tr = shaker.components.find((c) => c.matchName === 'AE.ADBE Geometry2')!;
      expect(tr).toBeDefined();
      expect(tr.anchorType).toBe(0);
      const uniform = tr.params.find((p) => p.displayName === 'Uniform Scale');
      expect(uniform?.value).toBe(true);
      const scaleH = tr.params.find((p) => p.displayName === 'Scale Height')!;
      expect(scaleH.keyframes?.length).toBeGreaterThanOrEqual(4);
      expect(scaleH.keyframes![0].outInfluence).toBeCloseTo(1, 4);
      expect(scaleH.keyframes![0].outVelocity).toBeGreaterThan(200);
      const pos = tr.params.find((p) => p.displayName === 'Position')!;
      expect(pos.keyframes![0].spatialInterp).toBe(5);
      expect(pos.keyframes![0].outTanX).not.toBe(0);
    }
  });

  it('detects transition presets via TransitionDuration and trims leading spaces in display names', () => {
    const TRANSITION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <Tree ObjectID="1" ClassID="177f2841-dd5b-43bd-9d9a-79e231bd47dd" Version="1">
    <RootBin ObjectRef="2"/>
  </Tree>
  <BinTreeItem ObjectID="2" ClassID="5e0f46fa-384f-4c09-bc53-0b8e2b7005b5" Version="4">
    <TreeItemBase Version="4"><Name>Root</Name></TreeItemBase>
    <Items Version="1"><Item Index="0" ObjectRef="10"/><Item Index="1" ObjectRef="20"/></Items>
  </BinTreeItem>
  <TreeItem ObjectID="10" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name>Push UP</Name>
      <Data ObjectRef="11"/>
    </TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="11" ClassID="e56c9ba0-91cb-4f21-9174-c1b52448c6c9" Version="2">
    <FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="12"/></FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="12" ClassID="ee52a7d2-069e-47f7-aa30-e3e3286b65a3" Version="3">
    <Component ObjectRef="13"/>
    <FilterMatchName>AE.AE_Impact_Push</FilterMatchName>
    <TransitionDuration>144086346948</TransitionDuration>
    <Type>1</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="13" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">
    <Component Version="7">
      <DisplayName>Push</DisplayName>
      <Params Version="1"/>
    </Component>
    <MatchName>AE.AE_Impact_Push</MatchName>
  </VideoFilterComponent>
  <TreeItem ObjectID="20" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name>Glitch Out</Name>
      <Data ObjectRef="21"/>
    </TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="21" ClassID="e56c9ba0-91cb-4f21-9174-c1b52448c6c9" Version="2">
    <FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="22"/></FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="22" ClassID="ee52a7d2-069e-47f7-aa30-e3e3286b65a3" Version="3">
    <Component ObjectRef="23"/>
    <FilterMatchName>AE.BCC_VIDEOGLITCHDISSOLVE</FilterMatchName>
    <TransitionDuration>127008000000</TransitionDuration>
    <Type>1</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="23" ClassID="d10da199-beea-4dd1-b941-ed3a78766d50" Version="9">
    <Component Version="7">
      <DisplayName> BCC+Video Glitch Dissolve</DisplayName>
      <Params Version="1"/>
    </Component>
    <MatchName>AE.BCC_VIDEOGLITCHDISSOLVE</MatchName>
  </VideoFilterComponent>
</PremiereData>`;

    const presets = parsePrfpsetXml(TRANSITION_XML, 'transitions.prfpset');
    expect(presets).toHaveLength(2);

    const push = presets[0];
    expect(push.name).toBe('Push UP');
    expect(push.components[0].effectKind).toBe('videoTransition');
    expect(push.components[0].transitionDurationTicks).toBe(144086346948);
    expect(push.components[0].transitionEdge).toBe('auto');

    const glitchOut = presets[1];
    expect(glitchOut.name).toBe('Glitch Out');
    expect(glitchOut.components[0].displayName).toBe('BCC+Video Glitch Dissolve');
    expect(glitchOut.components[0].effectKind).toBe('videoTransition');
    expect(glitchOut.components[0].transitionDurationTicks).toBe(127008000000);
    expect(glitchOut.components[0].transitionEdge).toBe('end');
  });

  it('parses TransitionItem shortcut entries for video and audio transitions', () => {
    const SHORTCUT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <Tree ObjectID="1" ClassID="177f2841-dd5b-43bd-9d9a-79e231bd47dd" Version="1">
    <RootBin ObjectRef="2"/>
  </Tree>
  <BinTreeItem ObjectID="2" ClassID="5e0f46fa-384f-4c09-bc53-0b8e2b7005b5" Version="4">
    <TreeItemBase Version="4"><Name>Root</Name></TreeItemBase>
    <Items Version="1"><Item Index="0" ObjectRef="100"/></Items>
  </BinTreeItem>
  <BinTreeItem ObjectID="100" ClassID="5e0f46fa-384f-4c09-bc53-0b8e2b7005b5" Version="4">
    <TreeItemBase Version="4"><Name>Custom Bin 01</Name></TreeItemBase>
    <Items Version="1">
      <Item Index="0" ObjectRef="101"/>
      <Item Index="1" ObjectRef="102"/>
      <Item Index="2" ObjectRef="103"/>
    </Items>
  </BinTreeItem>
  <TreeItem ObjectID="101" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name> BCC+Flutter Cut</Name>
      <Data ObjectRef="201"/>
    </TreeItemBase>
  </TreeItem>
  <TransitionItem ObjectID="201" ClassID="3447ed75-594b-44d3-87db-1279a5ed5159" Version="1">
    <MediaType>228cda18-3625-4d2d-951e-348879e4ed93</MediaType>
    <MatchName>AE.BCC_FLUTTERCUT</MatchName>
  </TransitionItem>
  <TreeItem ObjectID="102" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name>FI: Glitch 2.0 Impacts</Name>
      <Data ObjectRef="202"/>
    </TreeItemBase>
  </TreeItem>
  <TransitionItem ObjectID="202" ClassID="3447ed75-594b-44d3-87db-1279a5ed5159" Version="1">
    <MediaType>228cda18-3625-4d2d-951e-348879e4ed93</MediaType>
    <MatchName>AE.AE_Impact_Glitch</MatchName>
  </TransitionItem>
  <TreeItem ObjectID="103" ClassID="025f59ac-1f29-42c0-9897-ada1059bd547" Version="3">
    <TreeItemBase Version="4">
      <Name>Audio Fade Out</Name>
      <Data ObjectRef="203"/>
    </TreeItemBase>
  </TreeItem>
  <TransitionItem ObjectID="203" ClassID="3447ed75-594b-44d3-87db-1279a5ed5159" Version="1">
    <MediaType>80b8e3d5-6dca-4195-aefb-cb5f407ab009</MediaType>
    <MatchName>AE.ADBE Exponential Fade</MatchName>
  </TransitionItem>
</PremiereData>`;

    const presets = parsePrfpsetXml(SHORTCUT_XML, 'shortcuts.prfpset');
    expect(presets).toHaveLength(3);

    expect(presets[0]).toMatchObject({
      name: 'BCC+Flutter Cut',
      folderPath: 'Custom Bin 01',
      source: 'prfpset',
    });
    expect(presets[0].components[0]).toMatchObject({
      displayName: 'BCC+Flutter Cut',
      matchName: 'AE.BCC_FLUTTERCUT',
      mediaType: 'video',
      effectKind: 'videoTransition',
      transitionEdge: 'auto',
      params: [],
    });

    expect(presets[1]).toMatchObject({
      name: 'FI: Glitch 2.0 Impacts',
      folderPath: 'Custom Bin 01',
    });
    expect(presets[1].components[0]).toMatchObject({
      displayName: 'FI: Glitch 2.0 Impacts',
      matchName: 'AE.AE_Impact_Glitch',
      mediaType: 'video',
      effectKind: 'videoTransition',
    });

    expect(presets[2].components[0]).toMatchObject({
      displayName: 'Audio Fade Out',
      matchName: 'AE.ADBE Exponential Fade',
      mediaType: 'audio',
      effectKind: 'audioTransition',
      transitionEdge: 'end',
    });
  });

  it('preserves anchor modes, unclamped out-of-anchor offsetRatios, full 8/14-field Bezier & spatial metadata, sorted keyframes, and unnamed Transform params', () => {
    const TICKS = 254016000000;
    // AnchorIn = 10s, AnchorOut = 12s (span = 2s)
    const aIn = 10 * TICKS;
    const aOut = 12 * TICKS;
    const tBefore = 9 * TICKS; // offsetRatio = -0.5, relSeconds = -1, outOffsetSeconds = 3
    const tMid = 10.5 * TICKS; // offsetRatio = 0.25, relSeconds = 0.5, outOffsetSeconds = 1.5
    const tAfter = 13 * TICKS; // offsetRatio = 1.5, relSeconds = 3, outOffsetSeconds = -1

    const ADVANCED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <Tree ObjectID="1"><RootBin ObjectRef="2"/></Tree>
  <BinTreeItem ObjectID="2">
    <TreeItemBase Version="4"><Name>Root</Name></TreeItemBase>
    <Items Version="1"><Item Index="0" ObjectRef="10"/><Item Index="1" ObjectRef="20"/></Items>
  </BinTreeItem>
  <TreeItem ObjectID="10">
    <TreeItemBase Version="4"><Name>Zoom In Type 0</Name><Data ObjectRef="11"/></TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="11">
    <FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="12"/></FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="12">
    <Component ObjectRef="13"/>
    <FilterMatchName>AE.ADBE Geometry2</FilterMatchName>
    <AnchorInPoint>${aIn}</AnchorInPoint>
    <AnchorOutPoint>${aOut}</AnchorOutPoint>
    <Type>0</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="13">
    <Component Version="7">
      <DisplayName>Transform</DisplayName>
      <Params Version="1">
        <Param Index="0" ObjectRef="100"/>
        <Param Index="1" ObjectRef="101"/>
        <Param Index="2" ObjectRef="102"/>
        <Param Index="3" ObjectRef="103"/>
        <Param Index="9" ObjectRef="104"/>
      </Params>
    </Component>
    <MatchName>AE.ADBE Geometry2</MatchName>
  </VideoFilterComponent>
  <PointComponentParam ObjectID="100">
    <Name>Anchor Point</Name>
    <ParameterControlType>6</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.5:0.5,0,0,0,0,0,0,5,4,0,0,0,0</StartKeyframe>
    <CurrentValue>0,0</CurrentValue>
  </PointComponentParam>
  <PointComponentParam ObjectID="101">
    <Name>Position</Name>
    <ParameterControlType>6</ParameterControlType>
    <IsTimeVarying>true</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.5:0.5,0,0,0,0,0,0,5,4,0,0,0,0</StartKeyframe>
    <Keyframes>${tAfter},0.6:0.4,5,0,0.9,0.4,0,0.33333333333333331,5,4,-0.02,0.01,0,0;${tBefore},0.5:0.5,5,2,0,0.33333333333333331,1.25,0.5,5,4,0,0,0.015,-0.008;</Keyframes>
  </PointComponentParam>
  <VideoComponentParam ObjectID="102">
    <ParameterControlType>4</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,true,0,0,0,0,0,0</StartKeyframe>
    <CurrentValue>false</CurrentValue>
    <ParameterID>11</ParameterID>
  </VideoComponentParam>
  <VideoComponentParam ObjectID="103">
    <Name>Scale Height</Name>
    <ParameterControlType>2</ParameterControlType>
    <IsTimeVarying>true</IsTimeVarying>
    <StartKeyframe>-91445760000000000,300.,0,0,0,0,0,0</StartKeyframe>
    <CurrentValue>0.</CurrentValue>
    <Keyframes>${tMid},525.,0,0,1123.876,0.16666666666666666,-9740.25,0.16666666666666666;${aIn},300.,5,0,0,0.16666666666666666,278.567,1;</Keyframes>
  </VideoComponentParam>
  <VideoComponentParam ObjectID="104">
    <ParameterControlType>4</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <StartKeyframe>-91445760000000000,true,0,0,0,0,0,0</StartKeyframe>
    <CurrentValue>false</CurrentValue>
    <ParameterID>9</ParameterID>
  </VideoComponentParam>
  <TreeItem ObjectID="20">
    <TreeItemBase Version="4"><Name>Anchor Out Preset</Name><Data ObjectRef="21"/></TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="21">
    <FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="22"/></FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="22">
    <Component ObjectRef="23"/>
    <FilterMatchName>AE.ADBE Gaussian Blur 2</FilterMatchName>
    <AnchorInPoint>${aIn}</AnchorInPoint>
    <AnchorOutPoint>${aOut}</AnchorOutPoint>
    <Type>2</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="23">
    <Component Version="7">
      <DisplayName>Gaussian Blur</DisplayName>
      <Params Version="1"><Param Index="0" ObjectRef="200"/></Params>
    </Component>
    <MatchName>AE.ADBE Gaussian Blur 2</MatchName>
  </VideoFilterComponent>
  <VideoComponentParam ObjectID="200">
    <Name>Blurriness</Name>
    <ParameterControlType>2</ParameterControlType>
    <IsTimeVarying>true</IsTimeVarying>
    <StartKeyframe>-91445760000000000,0.,0</StartKeyframe>
    <Keyframes>${tMid},10.,5,0,0,0.333,0,0.333;${aOut},50.,5,0,0,0.333,0,0.333;</Keyframes>
  </VideoComponentParam>
</PremiereData>`;

    const presets = parsePrfpsetXml(ADVANCED_XML, 'advanced.prfpset');
    expect(presets).toHaveLength(2);

    const tr = presets[0].components[0];
    expect(tr.anchorType).toBe(0);

    // Static StartKeyframe takes precedence over CurrentValue
    expect(tr.params[0].value).toEqual([0.5, 0.5]);

    // Unnamed ParameterID 11 -> 'Uniform Scale' (with StartKeyframe true overriding CurrentValue false)
    expect(tr.params[2].displayName).toBe('Uniform Scale');
    expect(tr.params[2].kind).toBe('boolean');
    expect(tr.params[2].value).toBe(true);

    // Unnamed ParameterID 9 -> "Use Composition's Shutter Angle"
    expect(tr.params[4].displayName).toBe("Use Composition's Shutter Angle");
    expect(tr.params[4].value).toBe(true);

    // 14-field Point2D keyframes sorted by ticks ascending, unclamped offsetRatio (<0 and >1)
    const posKfs = tr.params[1].keyframes!;
    expect(posKfs).toHaveLength(2);
    expect(posKfs[0].offsetRatio).toBeCloseTo(-0.5, 6);
    expect(posKfs[0].relSeconds).toBeCloseTo(-1, 6);
    expect(posKfs[0].outOffsetSeconds).toBeCloseTo(3, 6);
    expect(posKfs[0].presetSpanSeconds).toBeCloseTo(2, 6);
    expect(posKfs[0].temporalFlags).toBe(2);
    expect(posKfs[0].outVelocity).toBeCloseTo(1.25, 6);
    expect(posKfs[0].outInfluence).toBeCloseTo(0.5, 6);
    expect(posKfs[0].spatialInterp).toBe(5);
    expect(posKfs[0].spatialFlags).toBe(4);
    expect(posKfs[0].outTanX).toBeCloseTo(0.015, 6);
    expect(posKfs[0].outTanY).toBeCloseTo(-0.008, 6);

    expect(posKfs[1].offsetRatio).toBeCloseTo(1.5, 6);
    expect(posKfs[1].relSeconds).toBeCloseTo(3, 6);
    expect(posKfs[1].outOffsetSeconds).toBeCloseTo(-1, 6);
    expect(posKfs[1].inVelocity).toBeCloseTo(0.9, 6);
    expect(posKfs[1].inInfluence).toBeCloseTo(0.4, 6);
    expect(posKfs[1].inTanX).toBeCloseTo(-0.02, 6);
    expect(posKfs[1].inTanY).toBeCloseTo(0.01, 6);

    // 8-field scalar keyframes sorted by ticks ascending
    const scaleKfs = tr.params[3].keyframes!;
    expect(scaleKfs).toHaveLength(2);
    expect(scaleKfs[0].offsetRatio).toBeCloseTo(0, 6);
    expect(scaleKfs[0].outVelocity).toBeCloseTo(278.567, 6);
    expect(scaleKfs[0].outInfluence).toBeCloseTo(1, 6);
    expect(scaleKfs[1].offsetRatio).toBeCloseTo(0.25, 6);
    expect(scaleKfs[1].inVelocity).toBeCloseTo(1123.876, 6);
    expect(scaleKfs[1].outVelocity).toBeCloseTo(-9740.25, 6);

    // Type=2 AnchorToOutPoint
    const blur = presets[1].components[0];
    expect(blur.anchorType).toBe(2);
    expect(blur.params[0].keyframes![0].outOffsetSeconds).toBeCloseTo(1.5, 6);
    expect(blur.params[0].keyframes![1].outOffsetSeconds).toBeCloseTo(0, 6);
  });

  it('skips shortcut presets, flags ArbVideoComponentParam masks, and reads audio channel info', () => {
    const EDGE_CASE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <BinTree ObjectID="99" Version="1">
    <RootBin ObjectRef="1"/>
  </BinTree>
  <BinTreeItem ObjectID="1" Version="1">
    <Name>Presets</Name>
    <Items Version="1">
      <Item Index="0" ObjectRef="60"/>
      <Item Index="1" ObjectRef="61"/>
    </Items>
  </BinTreeItem>
  <TreeItem ObjectID="60" Version="1">
    <Name>Shortcut Should Skip</Name>
    <Data ObjectRef="2"/>
  </TreeItem>
  <TreeItem ObjectID="61" Version="1">
    <Name>Masked Audio Combo</Name>
    <Data ObjectRef="3"/>
  </TreeItem>
  <FilterPresetItem ObjectID="2" Version="1">
    <EffectIsShorcut>true</EffectIsShorcut>
    <FilterPresets Version="1">
      <FilterPreset Index="0" ObjectRef="10"/>
    </FilterPresets>
  </FilterPresetItem>
  <FilterPresetItem ObjectID="3" Version="1">
    <EffectIsShorcut>false</EffectIsShorcut>
    <FilterPresets Version="1">
      <FilterPreset Index="0" ObjectRef="10"/>
      <FilterPreset Index="1" ObjectRef="11"/>
    </FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="10" Version="1">
    <Component ObjectRef="20"/>
    <Type>0</Type>
  </FilterPreset>
  <FilterPreset ObjectID="11" Version="1">
    <Component ObjectRef="21"/>
    <Type>0</Type>
  </FilterPreset>
  <VideoFilterComponent ObjectID="20" Version="1">
    <DisplayName>Gaussian Blur</DisplayName>
    <MatchName>AE.ADBE Gaussian Blur 2</MatchName>
    <Params Version="1">
      <Param Index="0" ObjectRef="50"/>
    </Params>
  </VideoFilterComponent>
  <AudioFilterComponent ObjectID="21" Version="1">
    <DisplayName>Multiband Compressor</DisplayName>
    <AudioComponent ObjectRef="41"/>
    <MatchName>AE.ADBE MultibandCompressor</MatchName>
    <Params Version="1"/>
  </AudioFilterComponent>
  <AudioComponent ObjectID="41" Version="1">
    <ChannelType>2</ChannelType>
    <ChannelLayout>
      <ChannelLabel>0</ChannelLabel>
      <ChannelLabel>1</ChannelLabel>
      <ChannelLabel>2</ChannelLabel>
      <ChannelLabel>3</ChannelLabel>
      <ChannelLabel>4</ChannelLabel>
      <ChannelLabel>5</ChannelLabel>
    </ChannelLayout>
  </AudioComponent>
  <ArbVideoComponentParam ObjectID="50" Version="1">
    <Name>Mask Path</Name>
    <ParameterID>99</ParameterID>
  </ArbVideoComponentParam>
</PremiereData>`;

    const presets = parsePrfpsetXml(EDGE_CASE_XML, 'edge.prfpset');
    expect(presets).toHaveLength(1);
    expect(presets[0].name).toBe('Masked Audio Combo');
    expect(presets[0].maskLostEffects).toEqual(['Gaussian Blur']);

    const vfx = presets[0].components[0];
    expect(vfx.maskLost).toBe(true);

    const afx = presets[0].components[1];
    expect(afx.mediaType).toBe('audio');
    expect(afx.channelType).toBe(2);
    expect(afx.channelCount).toBe(6);
  });

  it('decodes UTF-8 BOM, UTF-16LE, and UTF-16BE .prfpset files cleanly and rejects corrupt XML in strict helpers', () => {
    const utf8Bom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(SAMPLE_PRPSET_XML, 'utf8'),
    ]);
    expect(parsePrfpsetXmlStrict(decodePrfpsetBuffer(utf8Bom), 'bom.prfpset')).toHaveLength(1);

    const utf16LeBody = Buffer.from(SAMPLE_PRPSET_XML, 'utf16le');
    const utf16Le = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16LeBody]);
    const utf16BeBody = Buffer.from(utf16LeBody);
    for (let i = 0; i + 1 < utf16BeBody.length; i += 2) {
      const tmp = utf16BeBody[i];
      utf16BeBody[i] = utf16BeBody[i + 1];
      utf16BeBody[i + 1] = tmp;
    }
    const utf16Be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16BeBody]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-prfpset-'));
    const prevUserProfile = process.env.USERPROFILE;
    try {
      process.env.USERPROFILE = tmpDir;
      const prfPath = path.join(tmpDir, 'utf16.prfpset');
      fs.writeFileSync(prfPath, utf16Le);
      expect(loadAllPremierePresets([prfPath])).toHaveLength(1);
      expect(loadPremierePresetFileStrict(prfPath)).toHaveLength(1);

      const prfBePath = path.join(tmpDir, 'utf16be.prfpset');
      fs.writeFileSync(prfBePath, utf16Be);
      expect(loadAllPremierePresets([prfBePath])).toHaveLength(1);
      expect(loadPremierePresetFileStrict(prfBePath)).toHaveLength(1);

      const badPath = path.join(tmpDir, 'corrupt.prfpset');
      fs.writeFileSync(badPath, '<NotPremiere/>', 'utf8');
      expect(() => loadPremierePresetFileStrict(badPath)).toThrow(/Invalid \.prfpset XML/);
    } finally {
      if (prevUserProfile === undefined) {
        delete process.env.USERPROFILE;
      } else {
        process.env.USERPROFILE = prevUserProfile;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses transition <Reverse>/<Direction>, TransitionItem component params, and comma-separated PointComponentParam CurrentValue', () => {
    const TRANSITION_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PremiereData Version="3">
  <Tree ObjectID="1" Version="1"><RootBin ObjectRef="2"/></Tree>
  <BinTreeItem ObjectID="2" Version="4">
    <TreeItemBase Version="4"><Name>Root</Name></TreeItemBase>
    <Items Version="1">
      <Item Index="0" ObjectRef="3"/>
      <Item Index="1" ObjectRef="4"/>
    </Items>
  </BinTreeItem>
  <TreeItem ObjectID="3" Version="3">
    <TreeItemBase Version="4"><Name>Push UP Out</Name><Data ObjectRef="10"/></TreeItemBase>
  </TreeItem>
  <TreeItem ObjectID="4" Version="3">
    <TreeItemBase Version="4"><Name>Legacy Push Reverse</Name><Data ObjectRef="30"/></TreeItemBase>
  </TreeItem>
  <FilterPresetItem ObjectID="10" Version="2">
    <FilterPresets Version="1"><FilterPreset Index="0" ObjectRef="11"/></FilterPresets>
  </FilterPresetItem>
  <FilterPreset ObjectID="11" Version="3">
    <Component ObjectRef="12"/>
    <FilterMatchName>AE.AE_Impact_Push</FilterMatchName>
    <TransitionDuration>127008000000</TransitionDuration>
    <Type>1</Type>
  </FilterPreset>
  <VideoTransitionComponent ObjectID="12" Version="9">
    <DisplayName>Push</DisplayName>
    <MatchName>AE.AE_Impact_Push</MatchName>
    <Reverse>true</Reverse>
    <Direction>2</Direction>
    <Params Version="1">
      <Param Index="0" ObjectRef="13"/>
    </Params>
  </VideoTransitionComponent>
  <PointComponentParam ObjectID="13" Version="4">
    <Name>Origin</Name>
    <ParameterControlType>6</ParameterControlType>
    <IsTimeVarying>false</IsTimeVarying>
    <CurrentValue>0.25,0.75</CurrentValue>
  </PointComponentParam>
  <TransitionItem ObjectID="30" Version="1">
    <MatchName>AE.ADBE Push</MatchName>
    <DisplayName>Push</DisplayName>
    <TransitionDuration>254016000000</TransitionDuration>
    <Reverse>true</Reverse>
  </TransitionItem>
</PremiereData>`;

    const parsed = parsePrfpsetXml(TRANSITION_XML, 'transitions.prfpset');
    expect(parsed).toHaveLength(2);

    const pushUp = parsed.find((p) => p.name === 'Push UP Out')!;
    expect(pushUp.components[0].effectKind).toBe('videoTransition');
    expect(pushUp.components[0].transitionEdge).toBe('end');
    expect(pushUp.components[0].params.find((p) => p.displayName === 'Origin')).toMatchObject({
      kind: 'point2d',
      value: [0.25, 0.75],
    });
    expect(pushUp.components[0].params.find((p) => p.displayName === 'Reverse')).toMatchObject({
      kind: 'boolean',
      value: true,
    });
    expect(pushUp.components[0].params.find((p) => p.displayName === 'Direction')).toMatchObject({
      kind: 'number',
      value: 2,
    });

    const legacyPush = parsed.find((p) => p.name === 'Legacy Push Reverse')!;
    expect(legacyPush.components[0].params.find((p) => p.displayName === 'Reverse')).toMatchObject({
      kind: 'boolean',
      value: true,
    });
  });
});
