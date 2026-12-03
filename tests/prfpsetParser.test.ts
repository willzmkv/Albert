import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { discoverPremierePresetFiles, parsePrfpsetXml } from '../src/node/prfpsetParser';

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
});
