/**
 * Albert Original Starter Pack Generator for Adobe After Effects
 * Target: After Effects 2022 - 2027 (ExtendScript ES3)
 *
 * Generates 9 original, clean Motion Graphics Templates (.mogrt) directly into:
 *   D:\MH_Export_mogrt\
 *     ├── Transitions\
 *     │     ├── Albert Slide Push Left.mogrt
 *     │     ├── Albert Whip Zoom In.mogrt
 *     │     └── Albert Glitch Flash Cut.mogrt
 *     ├── Titles & Typography\
 *     │     ├── Albert Modern Lower Third.mogrt
 *     │     ├── Albert Kinetic Big Title.mogrt
 *     │     └── Albert Boxed Subtitle.mogrt
 *     └── Graphic Components\
 *           ├── Albert Callout Pill.mogrt
 *           ├── Albert Accent Divider Bar.mogrt
 *           └── Albert Highlight Badge.mogrt
 *
 * Usage in After Effects:
 *   File > Scripts > Run Script File... -> select create_albert_starter_pack.jsx
 */

(function () {
  var OUTPUT_ROOT = "D:/MH_Export_mogrt";
  var WIDTH = 1920;
  var HEIGHT = 1080;
  var FPS = 30;

  function ensureFolder(pathStr) {
    var parts = pathStr.replace(/\\/g, "/").split("/");
    var acc = "";
    for (var i = 0; i < parts.length; i++) {
      if (i === 0 && parts[0].indexOf(":") !== -1) {
        acc = parts[0];
        continue;
      }
      if (!parts[i]) continue;
      acc += "/" + parts[i];
      var f = new Folder(acc);
      if (!f.exists) {
        f.create();
      }
    }
    return new Folder(acc);
  }

  function addControlNull(comp, name) {
    var ctrl = comp.layers.addNull(comp.duration);
    ctrl.name = name || "Controls";
    ctrl.guideLayer = true;
    ctrl.property("ADBE Transform Group").property("ADBE Opacity").setValue(0);
    return ctrl;
  }

  function addSliderControl(layer, comp, label, defaultVal) {
    var fx = layer.property("ADBE Effect Parade");
    var eff = fx.addProperty("ADBE Slider Control");
    eff.name = label;
    var val = eff.property("ADBE Slider Control-0001");
    val.setValue(defaultVal);
    promoteProperty(val, comp, label);
    return val;
  }

  function addColorControl(layer, comp, label, rgb01) {
    var fx = layer.property("ADBE Effect Parade");
    var eff = fx.addProperty("ADBE Color Control");
    eff.name = label;
    var val = eff.property("ADBE Color Control-0001");
    val.setValue([rgb01[0], rgb01[1], rgb01[2], 1]);
    promoteProperty(val, comp, label);
    return val;
  }

  function addCheckboxControl(layer, comp, label, defaultBool) {
    var fx = layer.property("ADBE Effect Parade");
    var eff = fx.addProperty("ADBE Checkbox Control");
    eff.name = label;
    var val = eff.property("ADBE Checkbox Control-0001");
    val.setValue(defaultBool ? 1 : 0);
    promoteProperty(val, comp, label);
    return val;
  }

  function promoteProperty(prop, comp, label) {
    try {
      if (prop.canAddToMotionGraphicsTemplate && prop.canAddToMotionGraphicsTemplate(comp)) {
        if (typeof prop.addToMotionGraphicsTemplateAs === "function") {
          prop.addToMotionGraphicsTemplateAs(comp, label);
        } else {
          prop.addToMotionGraphicsTemplate(comp);
        }
        return true;
      }
    } catch (e) {}
    return false;
  }

  function addTextLayer(comp, name, initialText, fontSize, fillRgb, just) {
    var tl = comp.layers.addText(initialText);
    tl.name = name;
    var docProp = tl.property("ADBE Text Properties").property("ADBE Text Document");
    var doc = docProp.value;
    doc.text = initialText;
    doc.fontSize = fontSize;
    doc.fillColor = fillRgb;
    if (just) {
      doc.justification = just;
    }
    doc.tracking = 10;
    docProp.setValue(doc);
    return tl;
  }

  function addRectShapeLayer(comp, name, w, h, roundness, fillColorRgb) {
    var sl = comp.layers.addShape();
    sl.name = name;
    var root = sl.property("ADBE Root Vectors Group");
    var grp = root.addProperty("ADBE Vector Group");
    grp.name = "RectGroup";
    var contents = grp.property("ADBE Vectors Group");
    var rect = contents.addProperty("ADBE Vector Shape - Rect");
    rect.property("ADBE Vector Rect Size").setValue([w, h]);
    rect.property("ADBE Vector Rect Roundness").setValue(roundness);
    var fill = contents.addProperty("ADBE Vector Graphic - Fill");
    fill.property("ADBE Vector Fill Color").setValue([
      fillColorRgb[0],
      fillColorRgb[1],
      fillColorRgb[2],
      1,
    ]);
    return sl;
  }

  function applyEasyEase(prop) {
    var ease = new KeyframeEase(0, 75);
    for (var k = 1; k <= prop.numKeys; k++) {
      try {
        prop.setInterpolationTypeAtKey(
          k,
          KeyframeInterpolationType.BEZIER,
          KeyframeInterpolationType.BEZIER
        );
        prop.setTemporalEaseAtKey(k, [ease], [ease]);
      } catch (e) {
        try {
          prop.setTemporalEaseAtKey(k, [ease, ease, ease], [ease, ease, ease]);
        } catch (e2) {}
      }
    }
  }

  function bindFillToControl(shapeLayer, ctrlLayerName, controlName) {
    var fillColor = shapeLayer
      .property("ADBE Root Vectors Group")
      .property("RectGroup")
      .property("ADBE Vectors Group")
      .property("ADBE Vector Graphic - Fill")
      .property("ADBE Vector Fill Color");
    fillColor.expression =
      'thisComp.layer("' + ctrlLayerName + '").effect("' + controlName + '")("Color")';
  }

  function bindTextFillToControl(textLayer, ctrlLayerName, controlName) {
    var anim = textLayer
      .property("ADBE Text Properties")
      .property("ADBE Text Animators")
      .addProperty("ADBE Text Animator");
    anim.name = "ColorCtrl";
    var prop = anim.property("ADBE Text Animator Properties").addProperty("ADBE Text Fill Color");
    prop.expression =
      'thisComp.layer("' + ctrlLayerName + '").effect("' + controlName + '")("Color")';
  }

  function exportCompAsMogrt(comp, subFolderName, fileBaseName, posterTime) {
    var dir = ensureFolder(OUTPUT_ROOT + "/" + subFolderName);
    var outFile = new File(dir.fsName + "/" + fileBaseName + ".mogrt");
    comp.motionGraphicsTemplateName = fileBaseName;
    comp.workAreaStart = 0;
    comp.workAreaDuration = comp.duration;
    comp.time = Math.max(0, Math.min(comp.duration - 0.05, posterTime));
    return comp.exportAsMotionGraphicsTemplate(true, outFile.fsName);
  }

  // ---------------------------------------------------------------------------
  // TRANSITIONS
  // ---------------------------------------------------------------------------

  function buildSlidePushTransition() {
    var dur = 0.8;
    var comp = app.project.items.addComp("Albert Slide Push Left", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Stripe Color", [0.24, 0.55, 1.0]);
    addSliderControl(ctrl, comp, "Motion Intensity", 100);
    addCheckboxControl(ctrl, comp, "Show Accent Wipe", true);

    var panel = addRectShapeLayer(comp, "WipePanel", WIDTH * 1.15, HEIGHT, 0, [0.08, 0.09, 0.11]);
    panel.motionBlur = true;
    var accent = addRectShapeLayer(comp, "AccentStripe", 26, HEIGHT, 0, [0.24, 0.55, 1.0]);
    accent.motionBlur = true;
    bindFillToControl(accent, "Controls", "Stripe Color");
    accent.property("ADBE Transform Group").property("ADBE Opacity").expression =
      'thisComp.layer("Controls").effect("Show Accent Wipe")("Checkbox") == 1 ? 100 : 0';

    var pPos = panel.property("ADBE Transform Group").property("ADBE Position");
    pPos.setValueAtTime(0.0, [WIDTH * 1.65, HEIGHT / 2]);
    pPos.setValueAtTime(0.38, [WIDTH / 2, HEIGHT / 2]);
    pPos.setValueAtTime(0.44, [WIDTH / 2, HEIGHT / 2]);
    pPos.setValueAtTime(dur, [-WIDTH * 0.65, HEIGHT / 2]);
    applyEasyEase(pPos);

    var aPos = accent.property("ADBE Transform Group").property("ADBE Position");
    aPos.setValueAtTime(0.0, [WIDTH * 1.08, HEIGHT / 2]);
    aPos.setValueAtTime(0.36, [0, HEIGHT / 2]);
    aPos.setValueAtTime(dur, [-WIDTH * 1.25, HEIGHT / 2]);
    applyEasyEase(aPos);

    comp.motionBlur = true;
    return exportCompAsMogrt(comp, "Transitions", "Albert Slide Push Left", 0.38);
  }

  function buildWhipZoomTransition() {
    var dur = 0.7;
    var comp = app.project.items.addComp("Albert Whip Zoom In", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Glow Color", [0.96, 0.72, 0.26]);
    addSliderControl(ctrl, comp, "Flash Peak Opacity", 65);

    var ring = comp.layers.addShape();
    ring.name = "ZoomRing";
    var grp = ring.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    grp.name = "RectGroup";
    var contents = grp.property("ADBE Vectors Group");
    var ell = contents.addProperty("ADBE Vector Shape - Ellipse");
    ell.property("ADBE Vector Ellipse Size").setValue([600, 600]);
    var stroke = contents.addProperty("ADBE Vector Graphic - Stroke");
    stroke.property("ADBE Vector Stroke Width").setValue(36);
    stroke.property("ADBE Vector Stroke Color").expression =
      'thisComp.layer("Controls").effect("Glow Color")("Color")';

    var rScale = ring.property("ADBE Transform Group").property("ADBE Scale");
    rScale.setValueAtTime(0.0, [15, 15]);
    rScale.setValueAtTime(0.35, [210, 210]);
    rScale.setValueAtTime(dur, [420, 420]);
    applyEasyEase(rScale);

    var rOp = ring.property("ADBE Transform Group").property("ADBE Opacity");
    rOp.setValueAtTime(0.0, 0);
    rOp.setValueAtTime(0.28, 95);
    rOp.setValueAtTime(dur, 0);

    var flash = addRectShapeLayer(comp, "LightFlash", WIDTH, HEIGHT, 0, [1, 1, 1]);
    bindFillToControl(flash, "Controls", "Glow Color");
    var fOp = flash.property("ADBE Transform Group").property("ADBE Opacity");
    fOp.setValueAtTime(0.0, 0);
    fOp.setValueAtTime(0.35, 65);
    fOp.setValueAtTime(dur, 0);
    fOp.expression =
      'linear(time, 0, 0.35, 0, thisComp.layer("Controls").effect("Flash Peak Opacity")("Slider"))';

    return exportCompAsMogrt(comp, "Transitions", "Albert Whip Zoom In", 0.35);
  }

  function buildGlitchFlashTransition() {
    var dur = 0.6;
    var comp = app.project.items.addComp("Albert Glitch Flash Cut", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Primary Slice Color", [0.24, 0.55, 1.0]);
    addColorControl(ctrl, comp, "Secondary Slice Color", [0.95, 0.25, 0.45]);

    for (var b = 0; b < 5; b++) {
      var slice = addRectShapeLayer(
        comp,
        "GlitchSlice_" + b,
        WIDTH * (0.45 + 0.1 * b),
        80 + b * 24,
        0,
        b % 2 === 0 ? [0.24, 0.55, 1.0] : [0.95, 0.25, 0.45]
      );
      bindFillToControl(
        slice,
        "Controls",
        b % 2 === 0 ? "Primary Slice Color" : "Secondary Slice Color"
      );
      var sPos = slice.property("ADBE Transform Group").property("ADBE Position");
      var yBase = 180 + b * 170;
      sPos.setValueAtTime(0.05 * b, [WIDTH * 0.25 + b * 120, yBase]);
      sPos.setValueAtTime(0.28 + 0.03 * b, [WIDTH * 0.72 - b * 80, yBase]);
      var sOp = slice.property("ADBE Transform Group").property("ADBE Opacity");
      sOp.setValueAtTime(0.0, 0);
      sOp.setValueAtTime(0.18, 92);
      sOp.setValueAtTime(0.42, 85);
      sOp.setValueAtTime(dur, 0);
    }

    return exportCompAsMogrt(comp, "Transitions", "Albert Glitch Flash Cut", 0.28);
  }

  // ---------------------------------------------------------------------------
  // TITLES & TYPOGRAPHY
  // ---------------------------------------------------------------------------

  function buildModernLowerThird() {
    var dur = 5.0;
    var comp = app.project.items.addComp("Albert Modern Lower Third", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Accent Color", [0.24, 0.55, 1.0]);
    addColorControl(ctrl, comp, "Panel Color", [0.09, 0.09, 0.11]);
    addColorControl(ctrl, comp, "Text Color", [0.95, 0.96, 0.98]);
    addSliderControl(ctrl, comp, "Padding Horizontal", 44);

    var bg = addRectShapeLayer(comp, "CardPanel", 680, 150, 12, [0.09, 0.09, 0.11]);
    bindFillToControl(bg, "Controls", "Panel Color");

    var bar = addRectShapeLayer(comp, "AccentBar", 10, 150, 4, [0.24, 0.55, 1.0]);
    bindFillToControl(bar, "Controls", "Accent Color");

    var title = addTextLayer(
      comp,
      "Headline",
      "JANE DOE",
      54,
      [0.95, 0.96, 0.98],
      ParagraphJustification.LEFT_JUSTIFY
    );
    var sub = addTextLayer(
      comp,
      "Subtitle",
      "CREATIVE DIRECTOR & FILMMAKER",
      24,
      [0.72, 0.75, 0.82],
      ParagraphJustification.LEFT_JUSTIFY
    );

    bindTextFillToControl(title, "Controls", "Text Color");
    bindTextFillToControl(sub, "Controls", "Accent Color");

    promoteProperty(
      title.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Headline"
    );
    promoteProperty(
      sub.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Subtitle"
    );

    title.property("ADBE Transform Group").property("ADBE Position").setValue([170, 865]);
    sub.property("ADBE Transform Group").property("ADBE Position").setValue([170, 912]);
    bg.property("ADBE Transform Group").property("ADBE Position").setValue([490, 882]);
    bar.property("ADBE Transform Group").property("ADBE Position").setValue([145, 882]);

    // Auto-resize card width based on text width
    var rectSize = bg
      .property("ADBE Root Vectors Group")
      .property("RectGroup")
      .property("ADBE Vectors Group")
      .property("ADBE Vector Shape - Rect")
      .property("ADBE Vector Rect Size");
    rectSize.expression =
      'var r1 = thisComp.layer("Headline").sourceRectAtTime(time, false);' +
      'var r2 = thisComp.layer("Subtitle").sourceRectAtTime(time, false);' +
      'var pad = thisComp.layer("Controls").effect("Padding Horizontal")("Slider");' +
      '[Math.max(r1.width, r2.width) + pad * 2 + 40, 150]';

    bg.property("ADBE Transform Group").property("ADBE Position").expression =
      'var sz = content("RectGroup").content("Rectangle Path 1").size;' +
      '[150 + sz[0] / 2, 882]';

    var tOp = title.property("ADBE Transform Group").property("ADBE Opacity");
    tOp.setValueAtTime(0.15, 0);
    tOp.setValueAtTime(0.55, 100);
    tOp.setValueAtTime(dur - 0.5, 100);
    tOp.setValueAtTime(dur, 0);

    var bScale = bar.property("ADBE Transform Group").property("ADBE Scale");
    bScale.setValueAtTime(0.0, [100, 0]);
    bScale.setValueAtTime(0.4, [100, 100]);
    bScale.setValueAtTime(dur - 0.4, [100, 100]);
    bScale.setValueAtTime(dur, [100, 0]);
    applyEasyEase(bScale);

    var bgOp = bg.property("ADBE Transform Group").property("ADBE Opacity");
    bgOp.setValueAtTime(0.05, 0);
    bgOp.setValueAtTime(0.45, 92);
    bgOp.setValueAtTime(dur - 0.4, 92);
    bgOp.setValueAtTime(dur, 0);

    var sOp = sub.property("ADBE Transform Group").property("ADBE Opacity");
    sOp.setValueAtTime(0.25, 0);
    sOp.setValueAtTime(0.65, 100);
    sOp.setValueAtTime(dur - 0.45, 100);
    sOp.setValueAtTime(dur, 0);

    return exportCompAsMogrt(comp, "Titles & Typography", "Albert Modern Lower Third", 1.5);
  }

  function buildKineticBigTitle() {
    var dur = 4.0;
    var comp = app.project.items.addComp("Albert Kinetic Big Title", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Title Color", [1.0, 1.0, 1.0]);
    addColorControl(ctrl, comp, "Tagline Color", [0.24, 0.55, 1.0]);
    addSliderControl(ctrl, comp, "Entrance Scale", 100);

    var mainText = addTextLayer(
      comp,
      "Main Title",
      "BOLD STORYTELLING",
      118,
      [1, 1, 1],
      ParagraphJustification.CENTER_JUSTIFY
    );
    var tagText = addTextLayer(
      comp,
      "Tagline",
      "DESIGNED IN PREMIERE PRO",
      32,
      [0.24, 0.55, 1.0],
      ParagraphJustification.CENTER_JUSTIFY
    );

    bindTextFillToControl(mainText, "Controls", "Title Color");
    bindTextFillToControl(tagText, "Controls", "Tagline Color");

    promoteProperty(
      mainText.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Main Title"
    );
    promoteProperty(
      tagText.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Tagline"
    );

    mainText.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2 - 10]);
    tagText.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2 + 78]);

    var mScale = mainText.property("ADBE Transform Group").property("ADBE Scale");
    mScale.setValueAtTime(0.0, [75, 75]);
    mScale.setValueAtTime(0.45, [104, 104]);
    mScale.setValueAtTime(0.65, [100, 100]);
    applyEasyEase(mScale);
    mScale.expression =
      'var k = value * (thisComp.layer("Controls").effect("Entrance Scale")("Slider") / 100); k;';

    var mOp = mainText.property("ADBE Transform Group").property("ADBE Opacity");
    mOp.setValueAtTime(0.0, 0);
    mOp.setValueAtTime(0.35, 100);
    mOp.setValueAtTime(dur - 0.45, 100);
    mOp.setValueAtTime(dur, 0);

    var tOp = tagText.property("ADBE Transform Group").property("ADBE Opacity");
    tOp.setValueAtTime(0.25, 0);
    tOp.setValueAtTime(0.65, 100);
    tOp.setValueAtTime(dur - 0.45, 100);
    tOp.setValueAtTime(dur, 0);

    return exportCompAsMogrt(comp, "Titles & Typography", "Albert Kinetic Big Title", 1.5);
  }

  function buildBoxedSubtitle() {
    var dur = 4.0;
    var comp = app.project.items.addComp("Albert Boxed Subtitle", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Box Color", [0.08, 0.08, 0.1]);
    addColorControl(ctrl, comp, "Text Color", [1, 1, 1]);
    addSliderControl(ctrl, comp, "Corner Radius", 18);
    addSliderControl(ctrl, comp, "Padding X", 38);

    var box = addRectShapeLayer(comp, "CaptionBox", 600, 86, 18, [0.08, 0.08, 0.1]);
    bindFillToControl(box, "Controls", "Box Color");

    var caption = addTextLayer(
      comp,
      "Caption",
      "Dynamic clean caption overlay",
      40,
      [1, 1, 1],
      ParagraphJustification.CENTER_JUSTIFY
    );
    bindTextFillToControl(caption, "Controls", "Text Color");
    promoteProperty(
      caption.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Caption Text"
    );

    caption.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, 912]);
    box.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, 898]);

    var rect = box
      .property("ADBE Root Vectors Group")
      .property("RectGroup")
      .property("ADBE Vectors Group")
      .property("ADBE Vector Shape - Rect");
    rect.property("ADBE Vector Rect Size").expression =
      'var r = thisComp.layer("Caption").sourceRectAtTime(time, false);' +
      'var px = thisComp.layer("Controls").effect("Padding X")("Slider");' +
      '[r.width + px * 2, r.height + 34]';
    rect.property("ADBE Vector Rect Roundness").expression =
      'thisComp.layer("Controls").effect("Corner Radius")("Slider")';

    var bOp = box.property("ADBE Transform Group").property("ADBE Opacity");
    bOp.setValueAtTime(0.0, 0);
    bOp.setValueAtTime(0.25, 92);
    bOp.setValueAtTime(dur - 0.3, 92);
    bOp.setValueAtTime(dur, 0);

    var cOp = caption.property("ADBE Transform Group").property("ADBE Opacity");
    cOp.setValueAtTime(0.05, 0);
    cOp.setValueAtTime(0.3, 100);
    cOp.setValueAtTime(dur - 0.25, 100);
    cOp.setValueAtTime(dur, 0);

    return exportCompAsMogrt(comp, "Titles & Typography", "Albert Boxed Subtitle", 1.4);
  }

  // ---------------------------------------------------------------------------
  // GRAPHIC COMPONENTS
  // ---------------------------------------------------------------------------

  function buildCalloutPill() {
    var dur = 4.0;
    var comp = app.project.items.addComp("Albert Callout Pill", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Pill Color", [0.12, 0.13, 0.16]);
    addColorControl(ctrl, comp, "Accent Color", [0.24, 0.55, 1.0]);
    addColorControl(ctrl, comp, "Text Color", [1, 1, 1]);

    var pill = addRectShapeLayer(comp, "PillBg", 380, 72, 36, [0.12, 0.13, 0.16]);
    bindFillToControl(pill, "Controls", "Pill Color");

    var dot = addRectShapeLayer(comp, "IndicatorDot", 22, 22, 11, [0.24, 0.55, 1.0]);
    bindFillToControl(dot, "Controls", "Accent Color");

    var label = addTextLayer(
      comp,
      "Label",
      "PRO FEATURE",
      30,
      [1, 1, 1],
      ParagraphJustification.LEFT_JUSTIFY
    );
    bindTextFillToControl(label, "Controls", "Text Color");
    promoteProperty(
      label.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Label Text"
    );

    pill.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2]);
    dot.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2 - 145, HEIGHT / 2]);
    label.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2 - 115, HEIGHT / 2 + 10]);

    var pScale = pill.property("ADBE Transform Group").property("ADBE Scale");
    pScale.setValueAtTime(0.0, [0, 100]);
    pScale.setValueAtTime(0.4, [105, 100]);
    pScale.setValueAtTime(0.55, [100, 100]);
    pScale.setValueAtTime(dur - 0.35, [100, 100]);
    pScale.setValueAtTime(dur, [0, 100]);
    applyEasyEase(pScale);

    var lOp = label.property("ADBE Transform Group").property("ADBE Opacity");
    lOp.setValueAtTime(0.2, 0);
    lOp.setValueAtTime(0.45, 100);
    lOp.setValueAtTime(dur - 0.3, 100);
    lOp.setValueAtTime(dur, 0);

    return exportCompAsMogrt(comp, "Graphic Components", "Albert Callout Pill", 1.5);
  }

  function buildAccentDividerBar() {
    var dur = 4.0;
    var comp = app.project.items.addComp("Albert Accent Divider Bar", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Line Color", [0.95, 0.96, 0.98]);
    addColorControl(ctrl, comp, "Center Dot Color", [0.24, 0.55, 1.0]);
    addSliderControl(ctrl, comp, "Bar Width", 920);
    addSliderControl(ctrl, comp, "Thickness", 6);

    var line = addRectShapeLayer(comp, "DividerLine", 920, 6, 3, [0.95, 0.96, 0.98]);
    bindFillToControl(line, "Controls", "Line Color");
    var rectSize = line
      .property("ADBE Root Vectors Group")
      .property("RectGroup")
      .property("ADBE Vectors Group")
      .property("ADBE Vector Shape - Rect")
      .property("ADBE Vector Rect Size");
    rectSize.expression =
      '[thisComp.layer("Controls").effect("Bar Width")("Slider"), thisComp.layer("Controls").effect("Thickness")("Slider")]';

    var centerDiamond = addRectShapeLayer(comp, "CenterDiamond", 22, 22, 2, [0.24, 0.55, 1.0]);
    bindFillToControl(centerDiamond, "Controls", "Center Dot Color");
    centerDiamond.property("ADBE Transform Group").property("ADBE Rotation").setValue(45);

    var lScale = line.property("ADBE Transform Group").property("ADBE Scale");
    lScale.setValueAtTime(0.0, [0, 100]);
    lScale.setValueAtTime(0.45, [100, 100]);
    lScale.setValueAtTime(dur - 0.45, [100, 100]);
    lScale.setValueAtTime(dur, [0, 100]);
    applyEasyEase(lScale);

    var dScale = centerDiamond.property("ADBE Transform Group").property("ADBE Scale");
    dScale.setValueAtTime(0.0, [0, 0]);
    dScale.setValueAtTime(0.35, [115, 115]);
    dScale.setValueAtTime(0.5, [100, 100]);
    dScale.setValueAtTime(dur - 0.4, [100, 100]);
    dScale.setValueAtTime(dur, [0, 0]);
    applyEasyEase(dScale);

    return exportCompAsMogrt(comp, "Graphic Components", "Albert Accent Divider Bar", 1.4);
  }

  function buildHighlightBadge() {
    var dur = 4.0;
    var comp = app.project.items.addComp("Albert Highlight Badge", WIDTH, HEIGHT, 1.0, dur, FPS);
    var ctrl = addControlNull(comp, "Controls");
    addColorControl(ctrl, comp, "Badge Color", [0.24, 0.55, 1.0]);
    addColorControl(ctrl, comp, "Text Color", [1, 1, 1]);

    var card = addRectShapeLayer(comp, "BadgeCard", 280, 110, 16, [0.24, 0.55, 1.0]);
    bindFillToControl(card, "Controls", "Badge Color");

    var valText = addTextLayer(
      comp,
      "Value",
      "+240%",
      52,
      [1, 1, 1],
      ParagraphJustification.CENTER_JUSTIFY
    );
    var subText = addTextLayer(
      comp,
      "SubLabel",
      "PERFORMANCE",
      20,
      [0.92, 0.95, 1],
      ParagraphJustification.CENTER_JUSTIFY
    );

    bindTextFillToControl(valText, "Controls", "Text Color");
    bindTextFillToControl(subText, "Controls", "Text Color");

    promoteProperty(
      valText.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Value Text"
    );
    promoteProperty(
      subText.property("ADBE Text Properties").property("ADBE Text Document"),
      comp,
      "Badge Subtitle"
    );

    card.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2]);
    valText.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2 + 2]);
    subText.property("ADBE Transform Group").property("ADBE Position").setValue([WIDTH / 2, HEIGHT / 2 + 34]);

    var cScale = card.property("ADBE Transform Group").property("ADBE Scale");
    cScale.setValueAtTime(0.0, [20, 20]);
    cScale.setValueAtTime(0.35, [108, 108]);
    cScale.setValueAtTime(0.52, [100, 100]);
    cScale.setValueAtTime(dur - 0.35, [100, 100]);
    cScale.setValueAtTime(dur, [0, 0]);
    applyEasyEase(cScale);

    var cOp = card.property("ADBE Transform Group").property("ADBE Opacity");
    cOp.setValueAtTime(0.0, 0);
    cOp.setValueAtTime(0.22, 100);
    cOp.setValueAtTime(dur - 0.25, 100);
    cOp.setValueAtTime(dur, 0);

    return exportCompAsMogrt(comp, "Graphic Components", "Albert Highlight Badge", 1.4);
  }

  function main() {
    ensureFolder(OUTPUT_ROOT);
    ensureFolder(OUTPUT_ROOT + "/Transitions");
    ensureFolder(OUTPUT_ROOT + "/Titles & Typography");
    ensureFolder(OUTPUT_ROOT + "/Graphic Components");

    app.beginUndoGroup("Albert Starter Pack Generation");
    app.beginSuppressDialogs();

    var results = [];
    var builders = [
      ["Transitions / Albert Slide Push Left", buildSlidePushTransition],
      ["Transitions / Albert Whip Zoom In", buildWhipZoomTransition],
      ["Transitions / Albert Glitch Flash Cut", buildGlitchFlashTransition],
      ["Titles & Typography / Albert Modern Lower Third", buildModernLowerThird],
      ["Titles & Typography / Albert Kinetic Big Title", buildKineticBigTitle],
      ["Titles & Typography / Albert Boxed Subtitle", buildBoxedSubtitle],
      ["Graphic Components / Albert Callout Pill", buildCalloutPill],
      ["Graphic Components / Albert Accent Divider Bar", buildAccentDividerBar],
      ["Graphic Components / Albert Highlight Badge", buildHighlightBadge],
    ];

    var okCount = 0;
    for (var i = 0; i < builders.length; i++) {
      var label = builders[i][0];
      var fn = builders[i][1];
      try {
        var exported = fn();
        if (exported) okCount++;
        results.push((exported ? "[OK]   " : "[WARN] ") + label);
      } catch (err) {
        results.push("[ERR]  " + label + " -> " + err.toString());
      }
    }

    app.endSuppressDialogs(false);
    app.endUndoGroup();

    alert(
      "Albert Starter Pack gerado!\nExportados: " +
        okCount +
        " / " +
        builders.length +
        " MOGRTs em:\n" +
        OUTPUT_ROOT +
        "\n\n" +
        results.join("\n")
    );
  }

  main();
})();
