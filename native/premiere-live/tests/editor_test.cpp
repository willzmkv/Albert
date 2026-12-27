// The graph editor on a plain bitmap, with a stand-in for Premiere. With a
// folder as argument, also saves pictures of it there.
#include "editor.hpp"

#include <objidl.h>
#include <cmath>
#include <gdiplus.h>
#include <stdio.h>

using namespace albert_live;

static int gFailures = 0;
#define CHECK(x) do { if (!(x)) { printf("FAIL line %d: %s\n", __LINE__, #x); ++gFailures; } } while (0)
static bool Near(double a, double b, double e = 1e-6) { return std::fabs(a - b) <= e; }

struct Fake : EditorHost {
  Editor* editor = nullptr;
  std::vector<Track> tracks;
  int commits = 0, chosen = 0;
  const wchar_t* refuse = nullptr;
  std::wstring answer;
  std::vector<Ease> saved;

  void Give() {
    for (Track& t : tracks) {
      for (Key& k : t.native.keys) MarkKind(k), k.kind = KindOf(k);
      t.curve = t.native.point ? PathToGraph(t.native, t.frame) : t.native;
    }
    editor->SetTracks(tracks);
  }
  void Redraw() override {}
  const wchar_t* Commit(const Track& track, const Curve& native) override {
    if (refuse) return refuse;
    ++commits;
    for (Track& t : tracks) {
      if (t.id == track.id) t.native = native;
    }
    Give();
    return nullptr;
  }
  int Menu(const std::vector<MenuItem>&, POINT) override { return chosen; }
  bool AskText(const wchar_t*, std::wstring& text, POINT) override {
    if (answer.empty()) return false;
    text = answer;
    return true;
  }
  bool SavePresets(const std::vector<Ease>& presets) override { saved = presets; return true; }
  void SaveSettings(const EditorSettings&) override {}
  bool ExportPresets(const std::vector<Ease>&, bool&) override { return true; }
  bool ImportPresets(std::vector<Ease>& presets, bool&) override { presets = saved; return true; }
};

struct Bench {
  Fake host;
  Editor editor{host};
  Bench() {
    host.editor = &editor;
    Track scale;
    scale.id = "scale";
    scale.name = L"Scale";
    for (int i = 0; i < 3; ++i) {
      Key k;
      k.time = static_cast<int64_t>((1 + 2 * i) * kTicksPerSecond);
      k.value = i == 0 ? 50 : i == 1 ? 150 : 100;
      scale.native.keys.push_back(k);
    }
    Track position;
    position.id = "position";
    position.name = L"Position";
    position.frame = {1920, 1080};
    position.native = scale.native;
    position.native.point = true;
    const double at[3][2] = {{0.25, 0.25}, {0.75, 0.5}, {0.5, 0.75}};
    for (int i = 0; i < 3; ++i) position.native.keys[i].x = at[i][0], position.native.keys[i].y = at[i][1];
    RoundPath(position.native);
    host.tracks = {scale, position};
    editor.Resize(560, 520, 1);
    editor.SetTime(0, 6, 2.2);
    host.Give();
  }
  const Curve& curve(int track = 0) { return editor.tracks()[track].curve; }
  void Click(POINT p, int keys = 0) { editor.Move(p.x, p.y, keys); editor.Down(p.x, p.y, keys); editor.Up(p.x, p.y, keys); }
  void Double(POINT p) { Click(p); editor.DoubleClick(p.x, p.y, 0); if (editor.Busy()) editor.Up(p.x, p.y, 0); }
  void Drag(POINT a, POINT b, int keys = 0) {
    editor.Move(a.x, a.y, keys);
    editor.Down(a.x, a.y, keys);
    editor.Move((a.x + b.x) / 2, (a.y + b.y) / 2, keys);
    editor.Move(b.x, b.y, keys);
    editor.Up(b.x, b.y, keys);
  }
  void Press(const wchar_t* label) { const POINT p = editor.ButtonCenter(label); CHECK(p.x > 0); Click(p); }
};

static void Save(Editor& e, int w, int h, const char* folder, const char* name) {
  Gdiplus::Bitmap bitmap(w, h, PixelFormat32bppRGB);
  Gdiplus::Graphics g(&bitmap);
  e.Paint(g);
  if (!folder) return;
  const CLSID png = {0x557cf406, 0x1a04, 0x11d3, {0x9a, 0x73, 0x00, 0x00, 0xf8, 0x1e, 0xf3, 0x2e}};
  wchar_t path[300];
  swprintf(path, 300, L"%hs\\%hs.png", folder, name);
  CHECK(bitmap.Save(path, &png, nullptr) == Gdiplus::Ok);
}

int main(int argc, char** argv) {
  const char* folder = argc > 1 ? argv[1] : nullptr;
  Gdiplus::GdiplusStartupInput input;
  ULONG_PTR token;
  Gdiplus::GdiplusStartup(&token, &input, nullptr);
  {
    Bench b;
    Editor& e = b.editor;
    b.Press(L"Easy ease");
    CHECK(b.host.commits == 0 && e.hint().find(L"Pick a keyframe") == 0);
    b.Click(e.KeyCenter(1));
    CHECK(e.selection().size() == 1);
    b.Press(L"Easy ease");
    CHECK(b.host.commits == 1 && b.curve().keys[1].mode == kBezier && b.curve().keys[1].velocity[0] == 0);

    // Both handles turn together, and Alt moves one alone.
    POINT h = e.HandleCenter(1, kOut, 0);
    b.Drag(h, {h.x, h.y - 30}, kCtrl);
    const double turned = b.curve().keys[1].velocity[kOut];
    CHECK(b.host.commits == 2 && turned > 5 && Near(b.curve().keys[1].velocity[kIn], turned));
    CHECK(Near(b.curve().keys[1].influence[kOut], 1.0 / 3, 0.01));
    h = e.HandleCenter(1, kOut, 0);
    b.Drag(h, {h.x + 20, h.y + 30}, kCtrl | kAlt);
    CHECK(Near(b.curve().keys[1].velocity[kIn], turned) && b.curve().keys[1].velocity[kOut] < turned);
    CHECK(b.curve().keys[1].influence[kOut] > 0.4);
    // Shift keeps the speed.
    h = e.HandleCenter(1, kIn, 0);
    b.Drag(h, {h.x - 40, h.y + 40}, kShift | kCtrl);
    CHECK(Near(b.curve().keys[1].velocity[kIn], turned));
    b.Press(L"Join");
    CHECK(Near(b.curve().keys[1].velocity[0], b.curve().keys[1].velocity[1]));
    Save(e, 560, 520, folder, "scale");

    // A refused change leaves everything as it was.
    const Curve before = b.curve();
    b.host.refuse = L"no";
    h = e.HandleCenter(1, kOut, 0);
    b.Drag(h, {h.x + 15, h.y + 25});
    CHECK(e.hint() == L"no" && Near(b.curve().keys[1].velocity[1], before.keys[1].velocity[1]));
    b.host.refuse = nullptr;
    // So does a drag that ends with the right button.
    e.Down(h.x, h.y, 0);
    e.Move(h.x + 20, h.y + 20, 0);
    e.CancelDrag();
    CHECK(Near(b.curve().keys[1].velocity[1], before.keys[1].velocity[1]));

    // Box, and every keyframe from the tab.
    b.Drag({2, 505 - 330}, {558, 480});
    CHECK(e.selection().size() == 3);
    b.Click(e.KeyCenter(0));
    b.Click(e.KeyCenter(1), kCtrl);
    CHECK(e.selection().size() == 2);
    const int commits = b.host.commits;
    b.Click(e.PresetCenter(12));  // Bounce out.
    CHECK(b.host.commits == commits + 1 && b.curve().keys.size() == 3 + StandardEases()[12].nodes.size() - 2);
    Save(e, 560, 520, folder, "bounce");
    b.Press(L"Easy ease");
    CHECK(b.curve().keys.size() == 3);

    b.Click(e.KeyCenter(1));
    b.Press(L"Copy");
    b.Click(e.KeyCenter(2));
    b.Press(L"Paste");
    CHECK(b.curve().keys[2].mode == kBezier && Near(b.curve().keys[2].influence[kIn], 1.0 / 3));
    b.Press(L"Hold");
    CHECK(b.curve().keys[2].mode == kHold);
    b.Press(L"Linear");
    CHECK(b.curve().keys[2].mode == kLinear);

    // Numbers.
    b.Press(L"Advanced");
    b.Click(e.KeyCenter(1));
    b.host.answer = L"62,5 %";
    b.Click({70, 485});
    CHECK(Near(b.curve().keys[1].influence[kIn], 0.625));
    b.host.answer = L"400";
    b.Click({70, 485});
    CHECK(Near(b.curve().keys[1].influence[kIn], 0.625) && e.hint().find(L"0.1") != std::wstring::npos);
    b.Drag({220, 485}, {260, 485});
    CHECK(std::fabs(b.curve().keys[1].velocity[kIn]) > 1);

    // Points.
    const int64_t t = static_cast<int64_t>(2 * kTicksPerSecond);
    const double there = Evaluate(b.curve(), t);
    POINT on = {lround(560 * 2 / 6.0), 0};
    const POINT k0 = e.KeyCenter(0), k1 = e.KeyCenter(1);
    on.y = lround(k0.y + (k1.y - k0.y) * (there - 50) / 100);
    b.Double(on);
    CHECK(b.curve().keys.size() == 4 && b.curve().keys[1].kind == kPoint && Near(b.curve().keys[1].value, there, 1.5));
    Save(e, 560, 520, folder, "point");
    const POINT p = e.KeyCenter(1);
    b.Drag(p, {p.x + 20, p.y - 25});
    CHECK(b.curve().keys[1].kind == kPoint && b.curve().keys[1].value > there + 5 && b.curve().keys[1].time > t);
    b.Double(e.KeyCenter(1));
    CHECK(b.curve().keys.size() == 3);

    // My presets.
    b.Click(e.KeyCenter(1));
    b.host.answer = L"Mine";
    b.Click(e.PresetCenter(15));
    CHECK(b.host.saved.size() == 1 && b.host.saved[0].name == L"Mine");
    b.host.chosen = 2;
    const POINT mine = e.PresetCenter(15);
    e.RightClick(mine.x, mine.y);
    CHECK(b.host.saved.empty());
  }
  {
    // A path overshoots with extra keyframes, shown as one ease.
    Bench b;
    Editor& e = b.editor;
    b.Press(L"Position");
    b.Click(e.PresetCenter(9));
    CHECK(b.host.commits == 0);
    const double long1 = b.curve(1).keys[2].value;
    b.Press(L"Straight path");
    CHECK(PathIsStraight(b.host.tracks[1].native) && b.curve(1).keys[2].value < long1);
    b.Click(e.KeyCenter(1));
    b.Click(e.PresetCenter(9));
    CHECK(b.host.tracks[1].native.keys.size() == 4 && b.curve(1).keys.size() == 3);
    CHECK(b.curve(1).keys[1].velocity[kIn] < 0);
    Save(e, 560, 520, folder, "position");
    b.Press(L"Easy ease");
    CHECK(b.host.tracks[1].native.keys.size() == 3);
    b.Press(L"Straight path");
    CHECK(!PathIsStraight(b.host.tracks[1].native) && Near(b.curve(1).keys[2].value, long1, 1e-3));
  }
  {
    // Small panels lose the presets first, then the speed graph.
    Bench b;
    b.editor.Resize(150, 500, 1);
    Save(b.editor, 150, 500, folder, "narrow");
    b.editor.Resize(300, 170, 1);
    Save(b.editor, 300, 170, folder, "short");
    b.editor.Resize(24, 16, 1);
    Save(b.editor, 24, 16, nullptr, "");
    b.host.tracks.clear();
    b.host.Give();
    b.Click({100, 100});
    Save(b.editor, 24, 16, nullptr, "");
  }
  printf(gFailures ? "%d failures\n" : "ok\n", gFailures);
  return gFailures != 0;
}
