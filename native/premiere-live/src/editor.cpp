#include "editor.hpp"

#include <objidl.h>
#include <algorithm>
#include <cmath>
#include <gdiplus.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>

namespace albert_live {

using Gdiplus::Color;
using Gdiplus::PointF;
using Gdiplus::RectF;

namespace {

const Color kBack(255, 29, 29, 29), kPanel(255, 38, 38, 38), kLine(255, 52, 52, 52), kText(255, 190, 190, 190);
const Color kDim(255, 120, 120, 120), kBright(255, 235, 235, 235), kButton(255, 54, 54, 54), kHover(255, 74, 74, 74);
const Color kAccent(255, 38, 128, 235), kValue(255, 75, 156, 245), kSpeed(255, 232, 148, 60), kWarn(255, 240, 170, 80);
const Color kPointColor(255, 246, 212, 70), kHandleLine(255, 130, 130, 130);

constexpr float kFontSize = 10.5f, kRow = 19, kGap = 4, kTitle = 15, kHandleRadius = 4, kKeyRadius = 3.6f, kReach = 7;
constexpr int64_t kLeastGap = static_cast<int64_t>(kTicksPerSecond / 500);

Gdiplus::Font* MakeFont(float scale) {
  for (const wchar_t* name : {L"Segoe UI", L"Tahoma", L"Arial"}) {
    Gdiplus::FontFamily family(name);
    if (family.IsAvailable()) return new Gdiplus::Font(&family, kFontSize * scale, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
  }
  return new Gdiplus::Font(Gdiplus::FontFamily::GenericSansSerif(), kFontSize * scale, Gdiplus::FontStyleRegular, Gdiplus::UnitPixel);
}

Gdiplus::Font& Font(float scale) {
  static std::map<int, Gdiplus::Font*> fonts;
  Gdiplus::Font*& font = fonts[static_cast<int>(scale * 100)];
  if (!font) font = MakeFont(scale);
  return *font;
}

// Written the same way whatever the locale.
std::wstring Figure(double v, int digits) {
  wchar_t text[48];
  if (std::fabs(v) < 0.5 * std::pow(10.0, -digits)) v = 0;
  swprintf(text, 48, L"%.*f", digits, v);
  for (wchar_t* p = text; *p; ++p) {
    if (*p == L',') *p = L'.';
  }
  return text;
}

int DigitsFor(double step) { return step >= 1 ? 0 : std::min(5, static_cast<int>(std::ceil(-std::log10(step) - 1e-9))); }

bool ParseFigure(const std::wstring& text, double& out) {
  std::string plain;
  for (const wchar_t c : text) {
    if (c == L',') plain += '.';
    else if (c == L'%' || c == L' ') continue;
    else if (c < 128) plain += static_cast<char>(c);
    else return false;
  }
  double sign = 1, value = 0, unit = 1;
  bool any = false, fraction = false;
  for (size_t i = 0; i < plain.size(); ++i) {
    const char c = plain[i];
    if (i == 0 && (c == '-' || c == '+')) sign = c == '-' ? -1 : 1;
    else if (c == '.' && !fraction) fraction = true;
    else if (c >= '0' && c <= '9') {
      any = true;
      if (fraction) value += (c - '0') * (unit /= 10);
      else value = value * 10 + (c - '0');
    } else return false;
  }
  out = sign * value;
  return any;
}

// The property's own limits, by its name in Premiere.
bool LimitsOf(const Track& t, double& low, double& high) {
  low = -1e300;
  high = 1e300;
  if (t.name.find(L"Opacity") == 0 || t.name.find(L"Opacidade") == 0) low = 0, high = 100;
  else if (t.name.find(L"Scale") == 0 || t.name.find(L"Escala") == 0) low = 0;
  else return false;
  return true;
}

}  // namespace

void Editor::Say(const std::wstring& text, bool problem) {
  hint_ = text;
  problem_ = problem;
  host_.Redraw();
}

float Editor::Width(const std::wstring& text) {
  if (widthScale_ != scale_) widths_.clear(), widthScale_ = scale_;
  auto known = widths_.find(text);
  if (known != widths_.end()) return known->second;
  HDC dc = CreateCompatibleDC(nullptr);
  float width;
  {
    Gdiplus::Graphics g(dc);
    RectF box;
    g.MeasureString(text.c_str(), -1, &Font(scale_), PointF(0, 0), &box);
    width = box.Width;
  }
  DeleteDC(dc);
  if (widths_.size() > 500) widths_.clear();
  return widths_[text] = width;
}

void Editor::Resize(int width, int height, float scale) {
  if (width == width_ && height == height_ && scale == scale_) return;
  width_ = width;
  height_ = height;
  scale_ = scale;
  Layout();
  host_.Redraw();
}

void Editor::SetTime(double start, double end, double playhead) {
  if (start == start_ && end == end_ && playhead == playhead_) return;
  start_ = start;
  end_ = end > start ? end : start + 1;
  playhead_ = playhead;
  host_.Redraw();
}

static bool SameKeys(const Curve& a, const Curve& b) {
  return std::equal(a.keys.begin(), a.keys.end(), b.keys.begin(), b.keys.end(), [](const Key& x, const Key& y) {
    return x.time == y.time && x.value == y.value && x.mode == y.mode && x.velocity[0] == y.velocity[0] && x.velocity[1] == y.velocity[1] &&
           x.influence[0] == y.influence[0] && x.influence[1] == y.influence[1];
  });
}

void Editor::SetTracks(std::vector<Track> tracks) {
  if (Busy()) return;
  // The row the user picks in the panel comes to the front of the graph.
  const void* pick = nullptr;
  for (const Track& t : tracks) {
    if (!t.selectedRow) continue;
    bool before = false;
    for (const Track& old : tracks_) before |= old.id == t.id && old.selectedRow;
    if (!before && !pick) pick = t.id;
  }
  // A message about the last change is stale once something else changes the curve.
  for (const Track& t : tracks) {
    if (t.id == currentId_ && Current() && !SameKeys(t.curve, Shown())) hint_.clear();
  }
  tracks_ = std::move(tracks);
  if (pick && pick != currentId_) currentId_ = pick, selection_.clear();
  current_ = -1;
  for (size_t i = 0; i < tracks_.size(); ++i) {
    if (tracks_[i].id == currentId_) current_ = static_cast<int>(i);
  }
  if (current_ < 0) {
    selection_.clear();
    current_ = tracks_.empty() ? -1 : 0;
    currentId_ = tracks_.empty() ? nullptr : tracks_[0].id;
    ranges_[0].fitted = ranges_[1].fitted = true;
  }
  if (Current()) {
    std::set<int64_t> still;
    for (const Key& k : Shown().keys) {
      if (selection_.count(k.time)) still.insert(k.time);
    }
    selection_ = still;
  }
  hot_ = {};
  Layout();
  Fit(false);
  host_.Redraw();
}

// ---- Geometry

double Editor::Ruler(int64_t time) { return Current()->rulerStart + Current()->rulerRate * Seconds(time); }
int64_t Editor::KeyTime(double ruler) { return llround((ruler - Current()->rulerStart) / Current()->rulerRate * kTicksPerSecond); }
float Editor::X(double ruler) const { return static_cast<float>(std::clamp((ruler - start_) / (end_ - start_) * width_, -1e6, 1e6)); }
double Editor::TimeAt(float x) const { return start_ + (end_ - start_) * x / std::max(1, width_); }

float Editor::Y(int graph, double value) const {
  const Box& b = graphs_[graph];
  const Range& r = ranges_[graph];
  return static_cast<float>(std::clamp(b.y + b.h * (r.high - value) / (r.high - r.low), -1e6, 1e6));
}

double Editor::ValueAt(int graph, float y) const {
  const Box& b = graphs_[graph];
  const Range& r = ranges_[graph];
  return r.high - (r.high - r.low) * (y - b.y) / std::max(1.0f, b.h);
}

void Editor::Fit(bool force) {
  if (!Current()) return;
  const Curve& c = Shown();
  const int count = static_cast<int>(c.keys.size());
  if (!count) return;
  double low[2] = {1e300, 0}, high[2] = {-1e300, 0};
  for (int i = 0; i < count; ++i) {
    low[0] = std::min(low[0], c.keys[i].value);
    high[0] = std::max(high[0], c.keys[i].value);
    if (i + 1 == count) break;
    double a, b;
    Reach(c, i, a, b);
    low[0] = std::min(low[0], a);
    high[0] = std::max(high[0], b);
    if (SegmentIsBezier(c, i)) {  // Leave the handles in view too.
      const double dt = Seconds(c.keys[i + 1].time - c.keys[i].time);
      double influence, velocity;
      ReadHandle(c, i, kOut, influence, velocity);
      const double out = c.keys[i].value + velocity * influence * dt;
      ReadHandle(c, i + 1, kIn, influence, velocity);
      const double in = c.keys[i + 1].value - velocity * influence * dt;
      low[0] = std::min({low[0], out, in});
      high[0] = std::max({high[0], out, in});
    }
    const int64_t from = c.keys[i].time, span = c.keys[i + 1].time - from;
    for (int s = 0; s <= 48; ++s) {
      // The very ends belong to two segments: stay inside this one.
      const int64_t t = from + std::clamp<int64_t>(span / 48 * s, 1, span - 1);
      const double v = SpeedAt(c, t);
      low[1] = std::min(low[1], v);
      high[1] = std::max(high[1], v);
    }
  }
  for (int graph = 0; graph < 2; ++graph) {
    if (!force && !ranges_[graph].fitted) continue;
    double span = high[graph] - low[graph];
    if (!(span > 1e-9)) span = std::max(1e-3, std::fabs(high[graph]) * 0.2), low[graph] -= span / 2, high[graph] += span / 2;
    ranges_[graph] = {low[graph] - span * 0.13, high[graph] + span * 0.13, true};
  }
}

void Editor::Layout() {
  const float s = scale_, gap = kGap * s, row = kRow * s, right = width_ - gap;
  float x = gap, y = gap;
  tabs_.clear();
  buttons_.clear();
  presetBoxes_.clear();
  addBox_ = {};
  for (Box& f : fields_) f = {};
  graphs_[0] = graphs_[1] = {};
  auto place = [&](std::vector<Item>& into, const std::wstring& label, int id, bool on, bool enabled) {
    const float w = std::min(Width(label) + 10 * s, std::max(20.0f, right - gap));
    if (x + w > right && x > gap) x = gap, y += row + gap * 0.75f;
    into.push_back({{x, y, w, row}, label, id, on, enabled});
    x += w + gap * 0.75f;
  };
  auto next = [&] { x = gap; y += row + gap; };

  if (!tracks_.empty()) {
    for (size_t i = 0; i < tracks_.size(); ++i) place(tabs_, tracks_[i].name, static_cast<int>(i), static_cast<int>(i) == current_, true);
    next();
    const bool any = Current() && Shown().keys.size() > 0;
    static const wchar_t* const kLabels[] = {L"Easy ease", L"Ease in", L"Ease out", L"Linear", L"Hold", L"Join", L"Snap",
                                             L"Fit", L"Copy", L"Paste", L"Presets", L"Advanced", L"Straight path"};
    for (int id = kEasy; id <= kStraight; ++id) {
      if (id == kStraight && !(Current() && Current()->native.point)) continue;
      const bool on = (id == kSnap && settings_.snap) || (id == kPresets && settings_.presets) || (id == kAdvanced && settings_.advanced) ||
                      (id == kStraight && PathIsStraight(Current()->native));
      place(buttons_, kLabels[id], id, on, any && (id != kPaste || copied_));
    }
    next();
  }

  const float footer = row, least = 90 * s;
  presetsFit_ = true;
  if (settings_.presets && Current()) {
    const float w = 27 * s, h = 19 * s, top = y;
    const int count = static_cast<int>(StandardEases().size() + mine_.size());
    for (int i = 0; i <= count; ++i) {
      if (x + w > right && x > gap) x = gap, y += h + 2 * s;
      const Box box = {x, y, w, h};
      if (i < count) presetBoxes_.push_back(box);
      else addBox_ = box;
      x += w + 2 * s;
    }
    y += h + gap;
    if (height_ - y - footer < least) {
      presetsFit_ = false;
      presetBoxes_.clear();
      addBox_ = {};
      y = top;
    }
  }

  float bottom = height_ - footer - gap;
  // Always there, even with nothing picked, or the graph would jump at each click.
  if (settings_.advanced && Current() && bottom - y > least + row) {
    bottom -= row + gap;
    const float w = (right - gap - 3 * gap) / 4;
    for (int i = 0; i < 4; ++i) fields_[i] = {gap + i * (w + gap), bottom + gap, w, row};
  }
  const float title = kTitle * s, room = bottom - y;
  twoGraphs_ = room > 150 * s;
  if (twoGraphs_) {
    const float first = (room - 2 * title) * 0.6f;
    graphs_[0] = {0, y + title, static_cast<float>(width_), first};
    graphs_[1] = {0, y + title + first + title, static_cast<float>(width_), room - 2 * title - first};
  } else {
    graphs_[0] = {0, y + title, static_cast<float>(width_), std::max(1.0f, room - title)};
  }
}

// ---- Keys and handles

std::vector<int> Editor::Selected() {
  std::vector<int> out;
  if (!Current()) return out;
  for (size_t i = 0; i < Shown().keys.size(); ++i) {
    if (selection_.count(Shown().keys[i].time)) out.push_back(static_cast<int>(i));
  }
  return out;
}

bool Editor::IsSelected(int key) { return selection_.count(Shown().keys[key].time) > 0; }

int Editor::PreviousKey(int key) {
  do --key; while (key >= 0 && Shown().keys[key].kind != kUserKey);
  return key;
}

int Editor::FollowingKey(int key) {
  const int count = static_cast<int>(Shown().keys.size());
  do ++key; while (key < count && Shown().keys[key].kind != kUserKey);
  return key < count ? key : -1;
}

bool Editor::HandleVisible(int key, int side) {
  const Curve& c = Shown();
  const int left = side == kIn ? key - 1 : key;
  if (left < 0 || left + 1 >= static_cast<int>(c.keys.size()) || c.keys[left].mode == kHold) return false;
  if (side == kIn && c.keys[key].mode == kHold) return false;
  if (selection_.empty()) return SegmentIsBezier(c, left) && c.keys.size() <= 24;
  return IsSelected(key);
}

bool Editor::HandlePlace(int key, int side, int graph, float& x, float& y) {
  if (!HandleVisible(key, side) || (graph == 1 && !twoGraphs_)) return false;
  const Curve& c = Shown();
  const int left = side == kIn ? key - 1 : key;
  const double dt = Seconds(c.keys[left + 1].time - c.keys[left].time) * (side == kIn ? -1 : 1);
  double influence, velocity;
  ReadHandle(c, key, static_cast<Side>(side), influence, velocity);
  x = X(Ruler(c.keys[key].time) + influence * dt * Current()->rulerRate);
  y = Y(graph, graph == 0 ? c.keys[key].value + velocity * influence * dt : velocity);
  return true;
}

Editor::Target Editor::Find(float x, float y) {
  for (const Item& t : tabs_) {
    if (t.box.Has(x, y)) return {Hit::kTab, t.id};
  }
  for (const Item& b : buttons_) {
    if (b.box.Has(x, y)) return {Hit::kButton, b.id};
  }
  for (size_t i = 0; i < presetBoxes_.size(); ++i) {
    if (presetBoxes_[i].Has(x, y)) return {Hit::kPreset, static_cast<int>(i)};
  }
  if (addBox_.Has(x, y)) return {Hit::kAddPreset, 0};
  for (int i = 0; i < 4; ++i) {
    if (fields_[i].Has(x, y)) return {Hit::kField, i};
  }
  if (!Current()) return {};
  Curve& c = Shown();
  const float reach = kReach * scale_;
  Target best;
  float nearest = reach;
  const int graphs = twoGraphs_ ? 2 : 1, count = static_cast<int>(c.keys.size());
  for (int graph = 0; graph < graphs; ++graph) {
    const Box& area = graphs_[graph];
    if (y < area.y - reach || y > area.y + area.h + reach) continue;
    for (int k = 0; k < count; ++k) {
      const float kx = X(Ruler(c.keys[k].time)), ky = Y(graph, graph == 0 ? c.keys[k].value : SpeedAt(c, c.keys[k].time));
      const float d = std::hypot(kx - x, ky - y);
      // A key wins over a handle that sits right on it.
      if (d < nearest) nearest = d, best = {Hit::kKey, k, 0, graph};
      for (int side = kIn; side <= kOut; ++side) {
        float hx, hy;
        if (!HandlePlace(k, side, graph, hx, hy)) continue;
        const float h = std::hypot(hx - x, hy - y);
        if (h < nearest) nearest = h, best = {Hit::kHandle, k, side, graph};
      }
    }
  }
  if (best.what != Hit::kNone) return best;
  for (int graph = 0; graph < graphs; ++graph) {
    if (!graphs_[graph].Has(x, y)) continue;
    const int64_t t = KeyTime(TimeAt(x));
    const bool inside = count > 1 && t > c.keys.front().time && t < c.keys.back().time;
    if (graph == 0 && inside && std::fabs(Y(0, Evaluate(c, t)) - y) < reach) return {Hit::kCurve, 0, 0, 0};
    return {Hit::kGraph, 0, 0, graph};
  }
  return {};
}

bool Editor::OverHandle() const { return hot_.what == Hit::kHandle || hot_.what == Hit::kKey || hot_.what == Hit::kButton || hot_.what == Hit::kTab || hot_.what == Hit::kPreset || hot_.what == Hit::kAddPreset; }

std::wstring Editor::Help(const Target& t) {
  switch (t.what) {
    case Hit::kTab: return tracks_[t.index].name + L": double-click to select every keyframe.";
    case Hit::kButton:
      switch (t.index) {
        case kEasy: return L"Eases into and out of the selected keyframes.";
        case kEaseIn: return L"Slows down before the selected keyframes.";
        case kEaseOut: return L"Speeds up gently after the selected keyframes.";
        case kLinearKey: return L"Constant speed.";
        case kHoldKey: return L"Keeps the value until the next keyframe.";
        case kJoin: return L"Same speed on both sides of the keyframe.";
        case kSnap: return L"Handles stick to useful positions. Ctrl does the opposite while you drag.";
        case kFit: return L"Shows the whole curve.";
        case kCopy: return L"Copies the ease of the selected keyframe.";
        case kPaste: return L"Pastes it on the selected keyframes.";
        case kPresets: return L"Shows or hides the ready-made curves.";
        case kAdvanced: return L"Exact numbers, and points you can add to the curve.";
        default: return L"Straightens the motion path. Click again to bend it back.";
      }
    case Hit::kPreset: {
      const Ease* e = PresetAt(t.index);
      return !e ? L"" : t.index < static_cast<int>(StandardEases().size()) ? e->name : e->name + L" (yours: right-click to rename or delete)";
    }
    case Hit::kAddPreset: return L"Saves the selected ease. Right-click to import or export.";
    case Hit::kField: return L"Drag to change, or click to type.";
    case Hit::kCurve:
      return settings_.advanced ? L"Double-click to add a point." : L"";
    case Hit::kKey:
      return Shown().keys[t.index].kind == kPoint ? L"A point: drag to move it, double-click to remove it." : L"";
    default: return L"";
  }
}

// ---- Edits

void Editor::Finish(Curve edited) {
  Track* t = Current();
  if (!t) return;
  const wchar_t* error = nullptr;
  Curve native = edited;
  if (t->native.point) error = GraphToPath(edited, native);
  if (!error) error = host_.Commit(*t, native);
  if (error) {
    Say(error, true);
    return;
  }
  t = Current();  // The commit may have reloaded the tracks.
  if (!t) return;
  double low, high, a, b;
  if (LimitsOf(*t, low, high)) {
    for (int i = 0; i + 1 < static_cast<int>(t->curve.keys.size()); ++i) {
      Reach(t->curve, i, a, b);
      if (a < low - 1e-6 || b > high + 1e-6) {
        Say(t->name + L" stops at its limit, so part of this curve is cut.", true);
        break;
      }
    }
  }
}

void Editor::FinishNative(const Curve& native) {
  if (const wchar_t* error = host_.Commit(*Current(), native)) Say(error, true);
}

// The points between two keyframes belong to the old ease: a new one replaces them.
static void DropPoints(Curve& c, std::vector<int>& keys, bool in, bool out) {
  for (size_t n = 0; n < keys.size(); ++n) {
    for (int side = kIn; side <= kOut; ++side) {
      if (side == kIn ? !in : !out) continue;
      const int key = keys[n];
      if (c.keys[key].kind != kUserKey) continue;
      int from = side == kIn ? key : key + 1, to = from;
      if (side == kIn) while (from > 0 && c.keys[from - 1].kind != kUserKey) --from;
      else while (to < static_cast<int>(c.keys.size()) && c.keys[to].kind != kUserKey) ++to;
      if (from == to) continue;
      std::vector<int> kept;
      size_t at = 0;
      for (size_t i = 0; i < keys.size(); ++i) {
        if (keys[i] >= from && keys[i] < to) continue;
        if (i == n) at = kept.size();
        kept.push_back(keys[i] >= to ? keys[i] - (to - from) : keys[i]);
      }
      RemoveKeys(c, from, to);
      keys = kept;
      n = at;
    }
  }
}

void Editor::Edit(int button, std::vector<int> keys) {
  Curve c = Shown();
  if (button == kHoldKey) {
    const size_t all = keys.size();
    keys.erase(std::remove_if(keys.begin(), keys.end(), [&](int k) { return c.keys[k].kind != kUserKey; }), keys.end());
    if (keys.empty() && all) return Say(L"An added point cannot hold.", true);
  }
  if (button == kJoin) {
    bool joined = true;
    for (const int k : keys) {
      const Key& key = c.keys[k];
      joined &= key.mode == kBezier && std::fabs(key.velocity[0] - key.velocity[1]) <= 1e-6 * (1 + std::fabs(key.velocity[0]));
    }
    if (joined) return Say(L"Already joined. Alt+drag moves one handle alone.");
  } else {
    DropPoints(c, keys, button != kEaseOut, button != kEaseIn && button != kPaste);
    if (button == kPaste) DropPoints(c, keys, false, true);
  }
  bool ok = true;
  for (const int k : keys) {
    switch (button) {
      case kEasy: ok &= EasyEase(c, k, true, true) || EasyEase(c, k, false, true); break;
      case kEaseIn: ok &= EasyEase(c, k, true, false); break;
      case kEaseOut: ok &= EasyEase(c, k, false, true); break;
      case kLinearKey: ok &= MakeLinear(c, k); break;
      case kHoldKey: ok &= MakeHold(c, k); break;
      case kJoin: ok &= JoinHandles(c, k); break;
      case kPaste: {
        if (copy_.mode == kHold) { ok &= MakeHold(c, k); break; }
        if (copy_.mode == kLinear) { ok &= MakeLinear(c, k); break; }
        c.keys[k].mode = c.keys[k].mode == kHold ? kLinear : c.keys[k].mode;
        ok &= MakeBezier(c, k, true, true);
        for (int side = kIn; side <= kOut; ++side) {
          c.keys[k].influence[side] = copy_.influence[side];
          c.keys[k].velocity[side] = copyShare_[side] * Slope(c, side == kIn ? k - 1 : k);
        }
        break;
      }
      default: break;
    }
  }
  hint_.clear();
  if (!ok) Say(button == kJoin ? L"The first and last keyframes have a single handle." : L"A keyframe on hold cannot ease in.", true);
  Finish(c);
}

void Editor::Press(int button) {
  hint_.clear();
  problem_ = false;
  switch (button) {
    case kSnap:
      settings_.snap = !settings_.snap;
      host_.SaveSettings(settings_);
      break;
    case kFit: Fit(true); break;
    case kPresets:
    case kAdvanced:
      if (button == kPresets) settings_.presets = !settings_.presets;
      else settings_.advanced = !settings_.advanced;
      host_.SaveSettings(settings_);
      Layout();
      if (button == kPresets && settings_.presets && !presetsFit_) Say(L"The panel is too short for the presets. Make it taller.", true);
      if (button == kAdvanced && settings_.advanced) Say(L"Double-click the curve to add a point, or a point to remove it.");
      break;
    case kStraight: ToggleStraight(); break;
    default: {
      std::vector<int> keys = Selected();
      // With a single ease in the property there is nothing to choose.
      if (keys.empty() && Shown().keys.size() == 2 && (button == kEasy || button == kLinearKey)) keys = {0, 1};
      if (keys.empty()) return Say(L"Pick a keyframe first.", true);
      if (button == kCopy) {
        const Curve& c = Shown();
        copy_ = c.keys[keys[0]];
        for (int side = kIn; side <= kOut; ++side) {
          double velocity;
          ReadHandle(c, keys[0], static_cast<Side>(side), copy_.influence[side], velocity);
          const double slope = Slope(c, side == kIn ? keys[0] - 1 : keys[0]);
          copyShare_[side] = slope != 0 ? velocity / slope : 0;
        }
        copied_ = true;
        Layout();
        return Say(L"Ease copied. Pick other keyframes and press Paste.");
      }
      if (button == kPaste && !copied_) return Say(L"Copy an ease first.", true);
      Edit(button, keys);
    }
  }
  host_.Redraw();
}

void Editor::ToggleStraight() {
  Track& t = *Current();
  if (!t.native.point) return;
  Curve next = t.native;
  const bool straighten = !PathIsStraight(next);
  if (straighten) {
    bends_[t.id] = next;
    StraightenPath(next);
  } else {
    auto known = bends_.find(t.id);
    bool same = known != bends_.end() && known->second.keys.size() == next.keys.size();
    for (size_t i = 0; same && i < next.keys.size(); ++i) {
      const Key &a = known->second.keys[i], &b = next.keys[i];
      same = a.time == b.time && a.x == b.x && a.y == b.y;
    }
    if (same) {
      for (size_t i = 0; i < next.keys.size(); ++i) {
        const Key& k = known->second.keys[i];
        next.keys[i].spatialMode = k.spatialMode;
        next.keys[i].spatialFlags = k.spatialFlags;
        std::copy(k.tangent, k.tangent + 4, next.keys[i].tangent);
      }
    } else if (!RoundPath(next)) {
      return Say(L"This path has no corners to bend.", true);
    }
  }
  // The path gets shorter or longer. Scale the speeds so the timing stays.
  for (size_t i = 0; i + 1 < next.keys.size(); ++i) {
    const double before = PathLength(t.native.keys[i], t.native.keys[i + 1]), after = PathLength(next.keys[i], next.keys[i + 1]);
    const double ratio = before > 0 ? after / before : 1;
    next.keys[i].velocity[kOut] *= ratio;
    next.keys[i + 1].velocity[kIn] *= ratio;
  }
  Say(straighten ? L"Motion path straightened." : L"Motion path bent.");
  FinishNative(next);
}

// Sets one handle. Joined handles turn together unless `alone`.
void Editor::SetSide(int key, int side, double influence, double velocity, bool alone) {
  Curve& c = Shown();
  c = before_;
  const Key old = c.keys[key];
  const bool joined = old.mode == kBezier && key > 0 && key + 1 < static_cast<int>(c.keys.size()) && c.keys[key - 1].mode != kHold &&
                      std::fabs(old.velocity[0] - old.velocity[1]) <= 1e-6 * (1 + std::fabs(old.velocity[0]));
  if (!SetHandle(c, key, static_cast<Side>(side), influence, velocity)) return;
  if (joined && !alone) c.keys[key].velocity[1 - side] = velocity;
}

void Editor::DragHandle(float x, float y, int keys) {
  const int key = grabbed_.index, side = grabbed_.side, graph = grabbed_.graph;
  const Curve& c = before_;
  const int left = side == kIn ? key - 1 : key;
  if (left < 0 || left + 1 >= static_cast<int>(c.keys.size())) return;
  const double dt = Seconds(c.keys[left + 1].time - c.keys[left].time), sign = side == kIn ? -1 : 1;
  const double pixels = dt * Current()->rulerRate / (end_ - start_) * width_;  // Of the whole segment.
  if (!(pixels > 0)) return;
  const bool snap = settings_.snap != ((keys & kCtrl) != 0);
  double influence = std::clamp((TimeAt(x) - Ruler(c.keys[key].time)) * sign / (dt * Current()->rulerRate), 0.01, 1.0);
  if (snap) {
    double best = 6 * scale_ / pixels, to = influence;
    for (const double stop : {1.0 / 6, 0.25, 1.0 / 3, 0.5, 2.0 / 3, 0.75, 1.0}) {
      if (std::fabs(stop - influence) <= best) best = std::fabs(stop - influence), to = stop;
    }
    influence = to;
  }
  double oldInfluence, oldVelocity;
  ReadHandle(c, key, static_cast<Side>(side), oldInfluence, oldVelocity);
  double velocity = oldVelocity;
  if (!(keys & kShift)) {
    velocity = graph == 0 ? (ValueAt(0, y) - c.keys[key].value) * sign / (dt * influence) : ValueAt(1, y);
    if (snap) {
      double unit = (ranges_[graph].high - ranges_[graph].low) / std::max(1.0f, graphs_[graph].h);
      if (graph == 0) unit /= dt * influence;
      double best = 6 * scale_ * unit, to = velocity;
      double otherInfluence, other;
      ReadHandle(c, key, static_cast<Side>(1 - side), otherInfluence, other);
      for (const double stop : {0.0, Slope(c, left), c.keys[key].mode == kBezier ? other : 0.0}) {
        if (std::fabs(stop - velocity) <= best) best = std::fabs(stop - velocity), to = stop;
      }
      velocity = to;
    }
  }
  SetSide(key, side, influence, velocity, (keys & kAlt) != 0);
}

void Editor::DragPoint(float x, float y, int keys) {
  Curve& c = Shown();
  const int key = grabbed_.index;
  if (key < 1 || key + 1 >= static_cast<int>(before_.keys.size())) return;
  c = before_;
  const int64_t low = c.keys[key - 1].time + kLeastGap, high = c.keys[key + 1].time - kLeastGap;
  if (low >= high) return;
  Key& k = c.keys[key];
  k.time = std::clamp(KeyTime(TimeAt(x)), low, high);
  if (!(keys & kShift)) {
    k.value = ValueAt(0, y);
    if (settings_.snap != ((keys & kCtrl) != 0)) {
      double best = 6 * scale_ * (ranges_[0].high - ranges_[0].low) / std::max(1.0f, graphs_[0].h), to = k.value;
      for (const Key& other : before_.keys) {
        if (other.kind == kUserKey && std::fabs(other.value - k.value) <= best) best = std::fabs(other.value - k.value), to = other.value;
      }
      k.value = to;
    }
  }
}

int Editor::FieldKey() {
  if (!Current()) return -1;
  const std::vector<int> keys = Selected();
  return keys.empty() ? -1 : keys[0];
}

void Editor::DragField(float x, int keys) {
  const int key = FieldKey(), side = grabbed_.index / 2;
  if (key < 0) return;
  double steps = (x - pressX_) / scale_;
  if (keys & kShift) steps *= 10;
  if (keys & kCtrl) steps /= 10;
  double influence = fieldInfluence_, velocity = fieldVelocity_;
  if (grabbed_.index % 2 == 0) {
    influence = std::clamp(influence + steps * 0.002, kMinInfluence, 1.0);
  } else {
    const double slope = std::fabs(Slope(before_, side == kIn ? key - 1 : key));
    const double unit = std::max({slope, std::fabs(velocity), (ranges_[1].high - ranges_[1].low) * 0.1});
    velocity += steps * unit * 0.01;
  }
  SetSide(key, side, influence, velocity, (keys & kAlt) != 0);
}

std::wstring Editor::FieldText(int field) {
  const int key = FieldKey(), side = field / 2;
  const Curve& c = Shown();
  const int left = side == kIn ? key - 1 : key;
  const bool has = key >= 0 && left >= 0 && left + 1 < static_cast<int>(c.keys.size()) && c.keys[left].mode != kHold &&
                   !(side == kIn && c.keys[key].mode == kHold);
  std::wstring text = side == kIn ? L"In " : L"Out ";
  if (!has) return text + L"-";
  double influence, velocity;
  ReadHandle(c, key, static_cast<Side>(side), influence, velocity);
  if (field % 2 == 0) return text + Figure(influence * 100, 1) + L"%";
  const bool pixels = Current()->native.point && Current()->frame.width > 0;
  return text + Figure(velocity, std::fabs(velocity) < 10 ? 2 : 1) + (pixels ? L" px/s" : L"/s");
}

void Editor::TypeField(int field, POINT at) {
  const int key = FieldKey(), side = field / 2;
  if (key < 0 || FieldText(field).back() == L'-') return;
  double influence, velocity;
  ReadHandle(Shown(), key, static_cast<Side>(side), influence, velocity);
  std::wstring text = field % 2 == 0 ? Figure(influence * 100, 2) : Figure(velocity, 3);
  const void* id = currentId_;
  if (!host_.AskText(field % 2 == 0 ? L"Influence (%)" : L"Speed", text, at)) return;
  double number;
  if (!Current() || currentId_ != id || FieldKey() != key) return;
  if (!ParseFigure(text, number)) return Say(L"That is not a number.", true);
  if (field % 2 == 0) {
    if (number < 0.1 || number > 100) return Say(L"Influence runs from 0.1 to 100%.", true);
    influence = number / 100;
  } else {
    velocity = number;
  }
  before_ = Shown();
  SetSide(key, side, influence, velocity, true);
  const Curve edited = Shown();
  Shown() = before_;
  Finish(edited);
}

// ---- Points and presets

void Editor::AddPoint(int64_t time) {
  Curve c = Shown();
  for (const Key& k : c.keys) {
    if (std::llabs(k.time - time) < kLeastGap) return Say(L"Too close to another keyframe.", true);
  }
  const int key = SplitAt(c, time, kPoint);
  if (key < 0) return Say(L"The value holds here: there is no curve to add a point to.", true);
  selection_ = {c.keys[key].time};
  Say(L"Point added. Premiere keeps it as a keyframe.");
  Finish(c);
}

void Editor::RemovePoints(bool all, int only) {
  Curve c = Shown();
  bool removed = false;
  for (int i = static_cast<int>(c.keys.size()) - 1; i >= 0; --i) {
    if (c.keys[i].kind == kUserKey || (!all && i != only)) continue;
    RemoveKeys(c, i, i + 1);
    removed = true;
  }
  if (!removed) return;
  Say(all ? L"Points removed." : L"Point removed.");
  Finish(c);
}

const Ease* Editor::PresetAt(int index) {
  const int standard = static_cast<int>(StandardEases().size());
  if (index < 0 || index >= standard + static_cast<int>(mine_.size())) return nullptr;
  return index < standard ? &StandardEases()[index] : &mine_[index - standard];
}

// Two neighbours picked: the ease between them. One picked: the ease into it.
std::vector<std::pair<int, int>> Editor::PairsToEase() {
  std::vector<int> stops;
  for (const int k : Selected()) {
    if (Shown().keys[k].kind == kUserKey) stops.push_back(k);
  }
  std::vector<std::pair<int, int>> pairs;
  for (size_t i = 0; i + 1 < stops.size(); ++i) {
    if (FollowingKey(stops[i]) == stops[i + 1]) pairs.push_back({stops[i], stops[i + 1]});
  }
  if (pairs.empty()) {
    for (const int k : stops) {
      if (PreviousKey(k) >= 0) pairs.push_back({PreviousKey(k), k});
      else if (FollowingKey(k) >= 0) pairs.push_back({k, FollowingKey(k)});
    }
  }
  if (stops.empty() && !Shown().keys.empty() && FollowingKey(0) >= 0 && FollowingKey(FollowingKey(0)) < 0) pairs.push_back({0, FollowingKey(0)});
  return pairs;
}

void Editor::UsePreset(int index) {
  const Ease* e = PresetAt(index);
  const auto pairs = PairsToEase();
  if (!e) return;
  if (pairs.empty()) return Say(L"Pick two keyframes to ease between them, or one to ease into it.", true);
  Curve c = Shown();
  for (size_t i = pairs.size(); i-- > 0;) {  // From the end, so indexes hold.
    int right = pairs[i].second;
    if (const wchar_t* error = ApplyEase(c, pairs[i].first, right, *e)) return Say(error, true);
  }
  Say(e->nodes.size() > 2 ? e->name + L": points were added to draw this curve." : e->name);
  Finish(c);
}

void Editor::SavePreset(POINT at) {
  const auto pairs = PairsToEase();
  Ease e;
  if (pairs.empty() || !CaptureEase(Shown(), pairs[0].first, pairs[0].second, e)) return Say(L"Pick one or two keyframes with an ease first.", true);
  if (mine_.size() >= kMaxPresets) return Say(L"You have 200 presets, the most allowed. Delete one first.", true);
  e.name = L"My preset";
  if (!host_.AskText(L"Preset name", e.name, at)) return;
  while (!e.name.empty() && e.name.back() == L' ') e.name.pop_back();
  if (e.name.empty()) return;
  std::vector<Ease> next = mine_;
  next.push_back(e);
  if (!host_.SavePresets(next)) return Say(L"The preset file could not be saved.", true);
  mine_ = next;
  Layout();
  Say(L"Saved: " + e.name);
}

void Editor::PresetMenu(int index, POINT at) {
  const int own = index - static_cast<int>(StandardEases().size());
  std::vector<EditorHost::MenuItem> items;
  if (own >= 0) items = {{1, L"Rename...", true}, {2, L"Delete", true}, {0, L"", true}};
  items.push_back({3, L"Import presets...", true});
  items.push_back({4, L"Export my presets...", !mine_.empty()});
  const int chosen = host_.Menu(items, at);
  std::vector<Ease> next = mine_;
  bool cancelled = false;
  switch (chosen) {
    case 1: {
      std::wstring name = mine_[own].name;
      if (!host_.AskText(L"Rename preset", name, at) || name.empty() || own >= static_cast<int>(mine_.size())) return;
      next[own].name = name;
      break;
    }
    case 2: next.erase(next.begin() + own); break;
    case 3: {
      std::vector<Ease> read;
      if (!host_.ImportPresets(read, cancelled)) return cancelled ? void() : Say(L"That file has no presets.", true);
      size_t added = 0;
      for (const Ease& e : read) {
        bool known = false;
        for (const Ease& m : next) known |= WritePresets({m}) == WritePresets({e});
        if (!known && next.size() < kMaxPresets) next.push_back(e), ++added;
      }
      if (!added) return Say(next.size() >= kMaxPresets ? L"You have 200 presets, the most allowed." : L"You already have these presets.");
      Say(std::to_wstring(added) + (added == 1 ? L" preset added." : L" presets added."));
      break;
    }
    case 4:
      if (!host_.ExportPresets(mine_, cancelled)) return cancelled ? void() : Say(L"The file could not be saved.", true);
      return Say(L"Presets exported.");
    default: return;
  }
  if (!host_.SavePresets(next)) return Say(L"The preset file could not be saved.", true);
  mine_ = next;
  hot_ = {};
  Layout();
  host_.Redraw();
}

void Editor::KeyMenu(const Target& target, POINT at) {
  const bool key = target.what == Hit::kKey || target.what == Hit::kHandle;
  const int64_t time = key ? Shown().keys[target.index].time : KeyTime(TimeAt(static_cast<float>(at.x)));
  if (key && !IsSelected(target.index)) selection_ = {time}, Layout(), host_.Redraw();
  const bool any = !selection_.empty(), point = key && Shown().keys[target.index].kind == kPoint;
  bool points = false;
  for (const Key& k : Shown().keys) points |= k.kind != kUserKey;
  std::vector<EditorHost::MenuItem> items = {
      {1 + kEasy, L"Easy ease", any}, {1 + kEaseIn, L"Ease in", any}, {1 + kEaseOut, L"Ease out", any},
      {1 + kLinearKey, L"Linear", any}, {1 + kHoldKey, L"Hold", any && !point}, {1 + kJoin, L"Join handles", any},
      {0, L"", true}, {1 + kCopy, L"Copy ease", any}, {1 + kPaste, L"Paste ease", any && copied_},
      {50, L"Save as a preset...", any}, {0, L"", true}};
  if (point) items.push_back({51, L"Remove point", true});
  else items.push_back({52, L"Add a point here", !key && target.what == Hit::kCurve});
  items.push_back({53, L"Remove every point", points});
  items.push_back({0, L"", true});
  items.push_back({1 + kFit, L"Fit", true});
  const void* id = currentId_;
  const int chosen = host_.Menu(items, at);
  if (!Current() || currentId_ != id) return;
  if (chosen == 50) SavePreset(at);
  else if (chosen == 51 && target.index < static_cast<int>(Shown().keys.size()) && Shown().keys[target.index].time == time) RemovePoints(false, target.index);
  else if (chosen == 52) AddPoint(time);
  else if (chosen == 53) RemovePoints(true, -1);
  else if (chosen) Press(chosen - 1);
}

// ---- Mouse

void Editor::Move(int px, int py, int keys) {
  const float x = static_cast<float>(px), y = static_cast<float>(py);
  lastX_ = x;
  lastY_ = y;
  if (drag_ == Drag::kNone) {
    const Target t = Find(x, y);
    if (t == hot_) return;
    hot_ = t;
    host_.Redraw();
    return;
  }
  if (std::fabs(x - pressX_) + std::fabs(y - pressY_) > 2) moved_ = true;
  if (!moved_ || !Current()) return;
  switch (drag_) {
    case Drag::kHandle: DragHandle(x + grabX_, y + grabY_, keys); break;
    case Drag::kPoint: DragPoint(x + grabX_, y + grabY_, keys); break;
    case Drag::kField: DragField(x, keys); break;
    case Drag::kPan: {
      Range& r = ranges_[grabbed_.graph];
      const double shift = (grabRange_.high - grabRange_.low) * (y - pressY_) / std::max(1.0f, graphs_[grabbed_.graph].h);
      r = {grabRange_.low + shift, grabRange_.high + shift, false};
      break;
    }
    case Drag::kBox: {
      selection_ = boxStart_;
      const float x0 = std::min(x, pressX_), x1 = std::max(x, pressX_), y0 = std::min(y, pressY_), y1 = std::max(y, pressY_);
      const Curve& c = Shown();
      for (const Key& k : c.keys) {
        const float kx = X(Ruler(k.time));
        if (kx < x0 || kx > x1) continue;
        for (int graph = 0; graph < (twoGraphs_ ? 2 : 1); ++graph) {
          const float ky = Y(graph, graph == 0 ? k.value : SpeedAt(c, k.time));
          if (ky >= y0 && ky <= y1) selection_.insert(k.time);
        }
      }
      break;
    }
    default: break;
  }
  host_.Redraw();
}

void Editor::Down(int px, int py, int keys) {
  const float x = static_cast<float>(px), y = static_cast<float>(py);
  CancelDrag();
  pressX_ = x;
  pressY_ = y;
  moved_ = false;
  hint_.clear();
  problem_ = false;
  hot_ = grabbed_ = Find(x, y);
  host_.Redraw();
  switch (grabbed_.what) {
    case Hit::kNone: return;
    case Hit::kTab:
      if (current_ != grabbed_.index) {
        current_ = grabbed_.index;
        currentId_ = tracks_[current_].id;
        selection_.clear();
        Fit(true);
        Layout();
      }
      return;
    case Hit::kButton:
    case Hit::kPreset:
    case Hit::kAddPreset: drag_ = Drag::kPress; return;
    default: break;
  }
  if (!Current()) return;
  before_ = Shown();
  if (grabbed_.what == Hit::kField) {
    const int key = FieldKey();
    if (key < 0 || FieldText(grabbed_.index).back() == L'-') return;
    ReadHandle(before_, key, static_cast<Side>(grabbed_.index / 2), fieldInfluence_, fieldVelocity_);
    drag_ = Drag::kField;
  } else if (grabbed_.what == Hit::kHandle) {
    float hx, hy;
    HandlePlace(grabbed_.index, grabbed_.side, grabbed_.graph, hx, hy);
    grabX_ = hx - x;
    grabY_ = hy - y;
    if (!IsSelected(grabbed_.index)) selection_ = {before_.keys[grabbed_.index].time}, Layout();
    drag_ = Drag::kHandle;
  } else if (grabbed_.what == Hit::kKey) {
    const int64_t time = before_.keys[grabbed_.index].time;
    if (keys & (kShift | kCtrl)) {
      if (!selection_.erase(time)) selection_.insert(time);
    } else if (!selection_.count(time)) {
      selection_ = {time};
    }
    const Key& k = before_.keys[grabbed_.index];
    if (k.kind == kPoint && grabbed_.graph == 0 && !(keys & kCtrl) && selection_.count(time)) {
      grabX_ = X(Ruler(time)) - x;
      grabY_ = Y(0, k.value) - y;
      drag_ = Drag::kPoint;
    } else {
      drag_ = Drag::kPress;
    }
    Layout();
  } else {
    boxStart_ = keys & (kShift | kCtrl) ? selection_ : std::set<int64_t>();
    drag_ = Drag::kBox;
  }
}

void Editor::Up(int px, int py, int keys) {
  const Drag was = drag_;
  drag_ = Drag::kNone;
  if (was == Drag::kNone || !Current()) return;
  const float x = static_cast<float>(px), y = static_cast<float>(py);
  if (grabbed_.what == Hit::kKey && !moved_ && !(keys & (kShift | kCtrl))) selection_ = {before_.keys[grabbed_.index].time};
  if (was == Drag::kHandle || was == Drag::kPoint || (was == Drag::kField && moved_)) {
    if (moved_) {
      Curve edited = Shown();
      if (was == Drag::kPoint) selection_ = {edited.keys[grabbed_.index].time};
      Shown() = before_;
      Finish(edited);
    }
  } else if (was == Drag::kField) {
    TypeField(grabbed_.index, {px, py});
  } else if (was == Drag::kBox) {
    if (!moved_) selection_ = boxStart_;
  } else if (was == Drag::kPress) {
    if (Find(x, y) == grabbed_) {
      if (grabbed_.what == Hit::kButton) Press(grabbed_.index);
      else if (grabbed_.what == Hit::kPreset) UsePreset(grabbed_.index);
      else if (grabbed_.what == Hit::kAddPreset) SavePreset({px, py});
    }
  }
  Layout();
  Fit(false);
  hot_ = Find(x, y);
  host_.Redraw();
}

void Editor::DoubleClick(int px, int py, int keys) {
  const Target t = Find(static_cast<float>(px), static_cast<float>(py));
  if (t.what == Hit::kTab) {
    Down(px, py, 0);
    if (!Current()) return;
    for (const Key& k : Shown().keys) selection_.insert(k.time);
    Layout();
    host_.Redraw();
  } else if (t.what == Hit::kKey && Shown().keys[t.index].kind == kPoint) {
    RemovePoints(false, t.index);
  } else if (t.what == Hit::kCurve && settings_.advanced) {
    AddPoint(KeyTime(TimeAt(static_cast<float>(px))));
  } else if (t.what == Hit::kGraph) {
    Fit(true);
    host_.Redraw();
  } else {
    Down(px, py, keys);
  }
}

void Editor::RightClick(int px, int py) {
  if (Busy()) return CancelDrag();
  const Target t = Find(static_cast<float>(px), static_cast<float>(py));
  if (t.what == Hit::kPreset || t.what == Hit::kAddPreset) PresetMenu(t.what == Hit::kPreset ? t.index : -1, {px, py});
  else if (t.what == Hit::kKey || t.what == Hit::kHandle || t.what == Hit::kCurve || t.what == Hit::kGraph) KeyMenu(t, {px, py});
}

void Editor::MiddleDown(int px, int py) {
  if (Busy() || !Current()) return;
  const float y = static_cast<float>(py);
  grabbed_ = {Hit::kGraph, 0, 0, twoGraphs_ && y > graphs_[1].y - kTitle * scale_ ? 1 : 0};
  grabRange_ = ranges_[grabbed_.graph];
  pressX_ = static_cast<float>(px);
  pressY_ = y;
  moved_ = false;
  drag_ = Drag::kPan;
  before_ = Shown();
}

void Editor::Wheel(int, int py, int delta) {
  if (Busy() || !Current()) return;
  const float y = static_cast<float>(py);
  const int graph = twoGraphs_ && y > graphs_[1].y - kTitle * scale_ ? 1 : 0;
  if (y < graphs_[graph].y) return;
  Range& r = ranges_[graph];
  const double at = ValueAt(graph, y), factor = std::pow(0.85, delta / 120.0);
  const double low = at + (r.low - at) * factor, high = at + (r.high - at) * factor;
  if (high - low < 1e-9 || high - low > 1e12) return;
  r = {low, high, false};
  host_.Redraw();
}

void Editor::Leave() {
  if (Busy() || hot_.what == Hit::kNone) return;
  hot_ = {};
  host_.Redraw();
}

void Editor::CancelDrag() {
  if (drag_ == Drag::kHandle || drag_ == Drag::kPoint || drag_ == Drag::kField) {
    if (Current()) Shown() = before_;
  }
  if (drag_ == Drag::kPan) ranges_[grabbed_.graph] = grabRange_;
  drag_ = Drag::kNone;
  host_.Redraw();
}

// ---- Drawing

static void Text(Gdiplus::Graphics& g, const std::wstring& text, float scale, RectF box, const Color& color, Gdiplus::StringAlignment align = Gdiplus::StringAlignmentNear) {
  Gdiplus::StringFormat format(Gdiplus::StringFormatFlagsNoWrap);
  format.SetAlignment(align);
  format.SetLineAlignment(Gdiplus::StringAlignmentCenter);
  format.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
  Gdiplus::SolidBrush brush(color);
  g.DrawString(text.c_str(), -1, &Font(scale), box, &format, &brush);
}

static void Pill(Gdiplus::Graphics& g, float x, float y, float w, float h, float r, const Color& color) {
  Gdiplus::GraphicsPath path;
  const float d = 2 * r;
  path.AddArc(x, y, d, d, 180, 90);
  path.AddArc(x + w - d, y, d, d, 270, 90);
  path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
  path.AddArc(x, y + h - d, d, d, 90, 90);
  path.CloseFigure();
  Gdiplus::SolidBrush brush(color);
  g.FillPath(&brush, &path);
}

void Editor::PaintPreset(Gdiplus::Graphics& g, const Box& box, const Ease& e, bool hot) {
  Pill(g, box.x, box.y, box.w, box.h, 2 * scale_, hot ? kHover : kPanel);
  const Curve c = EasePreview(e);
  double low = 0, high = 1;
  for (int i = 0; i + 1 < static_cast<int>(c.keys.size()); ++i) {
    double a, b;
    Reach(c, i, a, b);
    low = std::min(low, a);
    high = std::max(high, b);
  }
  const float pad = 4 * scale_, w = box.w - 2 * pad, h = box.h - 2 * pad;
  std::vector<PointF> points;
  constexpr int kSteps = 48;
  for (int i = 0; i <= kSteps; ++i) {
    const double v = Evaluate(c, c.keys.back().time / kSteps * i);
    points.push_back(PointF(box.x + pad + w * i / kSteps, box.y + pad + h * static_cast<float>((high - v) / (high - low))));
  }
  Gdiplus::Pen pen(hot ? kBright : kText, 1.3f * scale_);
  pen.SetLineJoin(Gdiplus::LineJoinRound);
  g.DrawLines(&pen, points.data(), static_cast<int>(points.size()));
}

void Editor::PaintGraph(Gdiplus::Graphics& g, int graph) {
  const Box& area = graphs_[graph];
  const Range& range = ranges_[graph];
  Curve& c = Shown();
  const float s = scale_;
  const bool path = Current()->native.point, pixels = Current()->frame.width > 0;
  const std::wstring title = graph == 0 ? (path ? pixels ? L"Distance along the path (pixels)" : L"Distance along the path (1 = the whole frame)" : L"Value")
                                        : (path && pixels ? L"Speed (pixels per second)" : L"Speed (per second)");
  Text(g, title, s, RectF(4 * s, area.y - kTitle * s, width_ - 8 * s, kTitle * s), graph == 0 ? kValue : kSpeed);
  Gdiplus::SolidBrush back(kPanel);
  g.FillRectangle(&back, area.x, area.y, area.w, area.h);
  g.SetClip(RectF(area.x, area.y, area.w, area.h));

  // Round values, about one line every 28 pixels.
  const double wanted = (range.high - range.low) * 28 * s / std::max(1.0f, area.h), power = std::pow(10.0, std::floor(std::log10(wanted)));
  const double step = wanted / power > 5 ? 10 * power : wanted / power > 2 ? 5 * power : wanted / power > 1 ? 2 * power : power;
  Gdiplus::Pen grid(kLine, 1), axis(Color(255, 78, 78, 78), 1);
  for (double v = std::ceil(range.low / step) * step; v <= range.high; v += step) {
    const float y = std::floor(Y(graph, v)) + 0.5f;
    g.DrawLine(std::fabs(v) < step * 0.01 ? &axis : &grid, 0.0f, y, area.w, y);
    if (y > area.y + 6 * s && y < area.y + area.h - 6 * s) Text(g, Figure(v, DigitsFor(step)), s * 0.92f, RectF(4 * s, y - 7 * s, 90 * s, 14 * s), kDim);
  }

  const int count = static_cast<int>(c.keys.size());
  if (count) {
    std::vector<PointF> line;
    const float first = X(Ruler(c.keys.front().time)), last = X(Ruler(c.keys.back().time));
    auto add = [&](int64_t t) {
      line.push_back(PointF(X(Ruler(t)), Y(graph, graph == 0 ? Evaluate(c, t) : SpeedAt(c, t))));
    };
    const Color color = graph == 0 ? kValue : kSpeed;
    if (graph == 0) line.push_back(PointF(std::min(0.0f, first), Y(0, c.keys.front().value)));
    for (int k = 0; k + 1 < count; ++k) {
      const int64_t from = c.keys[k].time, to = c.keys[k + 1].time;
      const float x0 = X(Ruler(from)), x1 = X(Ruler(to));
      if (x1 < 0 || x0 > width_) continue;
      add(from + 1);
      // Only the visible part, one sample per pixel.
      const float a = std::max(0.0f, x0), b = std::min(static_cast<float>(width_), x1);
      for (float x = std::floor(a) + 1; x < b; x += 1) {
        const int64_t t = KeyTime(TimeAt(x));
        if (t > from && t < to) add(t);
      }
      add(to - 1);
    }
    if (graph == 0) line.push_back(PointF(last, Y(0, c.keys.back().value))), line.push_back(PointF(std::max(static_cast<float>(width_), last), Y(0, c.keys.back().value)));
    Gdiplus::Pen pen(color, 1.7f * s);
    pen.SetLineJoin(Gdiplus::LineJoinRound);
    if (line.size() > 1) g.DrawLines(&pen, line.data(), static_cast<int>(line.size()));
  }

  if (playhead_ >= 0 && playhead_ >= start_ && playhead_ <= end_) {
    Gdiplus::Pen pen(Color(255, 120, 170, 230), 1);
    const float x = std::floor(X(playhead_)) + 0.5f;
    g.DrawLine(&pen, x, area.y, x, area.y + area.h);
  }

  // Handles first, so the keys stay on top.
  Gdiplus::Pen arm(kHandleLine, 1);
  for (int k = 0; k < count; ++k) {
    const float kx = X(Ruler(c.keys[k].time)), ky = Y(graph, graph == 0 ? c.keys[k].value : SpeedAt(c, c.keys[k].time));
    for (int side = kIn; side <= kOut; ++side) {
      float hx, hy;
      if (!HandlePlace(k, side, graph, hx, hy)) continue;
      g.DrawLine(&arm, kx, graph == 0 ? ky : hy, hx, hy);
      const bool hot = (drag_ == Drag::kHandle ? grabbed_ : hot_) == Target{Hit::kHandle, k, side, graph};
      const float r = (hot ? kHandleRadius + 1.2f : kHandleRadius) * s;
      Gdiplus::SolidBrush fill(hot ? kBright : graph == 0 ? kValue : kSpeed);
      Gdiplus::Pen edge(kBright, 1);
      g.FillEllipse(&fill, hx - r, hy - r, 2 * r, 2 * r);
      g.DrawEllipse(&edge, hx - r, hy - r, 2 * r, 2 * r);
    }
  }
  for (int k = 0; k < count; ++k) {
    const float x = X(Ruler(c.keys[k].time)), y = Y(graph, graph == 0 ? c.keys[k].value : SpeedAt(c, c.keys[k].time));
    const bool selected = IsSelected(k), hot = hot_.what == Hit::kKey && hot_.index == k, point = c.keys[k].kind != kUserKey;
    const float r = (hot ? kKeyRadius + 1 : kKeyRadius) * s;
    Gdiplus::SolidBrush fill(point ? kPointColor : selected ? kBright : Color(255, 170, 170, 170));
    if (point) g.FillEllipse(&fill, x - r, y - r, 2 * r, 2 * r);
    else g.FillRectangle(&fill, x - r, y - r, 2 * r, 2 * r);
    if (selected) {
      Gdiplus::Pen ring(kAccent, 1.4f * s);
      const float o = r + 1.5f * s;
      if (point) g.DrawEllipse(&ring, x - o, y - o, 2 * o, 2 * o);
      else g.DrawRectangle(&ring, x - o, y - o, 2 * o, 2 * o);
    }
  }
  g.ResetClip();
}

void Editor::Paint(Gdiplus::Graphics& g) {
  const float s = scale_;
  g.SetSmoothingMode(Gdiplus::SmoothingModeAntiAlias);
  g.SetTextRenderingHint(Gdiplus::TextRenderingHintAntiAliasGridFit);
  g.Clear(kBack);
  auto item = [&](const Item& i, bool tab) {
    const bool hot = hot_.index == i.id && hot_.what == (tab ? Hit::kTab : Hit::kButton);
    const Color fill = i.on ? (tab ? kHover : kAccent) : hot && i.enabled ? kHover : tab ? kPanel : kButton;
    Pill(g, i.box.x, i.box.y, i.box.w, i.box.h, 3 * s, fill);
    Text(g, i.label, s, RectF(i.box.x, i.box.y, i.box.w, i.box.h), !i.enabled ? kDim : i.on ? kBright : kText, Gdiplus::StringAlignmentCenter);
  };
  for (const Item& t : tabs_) item(t, true);
  for (const Item& b : buttons_) item(b, false);
  if (!Current()) {
    Text(g, L"Add two keyframes to a property to see its curve.", s, RectF(0, 0, static_cast<float>(width_), static_cast<float>(height_)), kDim, Gdiplus::StringAlignmentCenter);
    return;
  }
  for (size_t i = 0; i < presetBoxes_.size(); ++i) {
    PaintPreset(g, presetBoxes_[i], *PresetAt(static_cast<int>(i)), hot_.what == Hit::kPreset && hot_.index == static_cast<int>(i));
  }
  if (addBox_.w > 0) {
    Pill(g, addBox_.x, addBox_.y, addBox_.w, addBox_.h, 2 * s, hot_.what == Hit::kAddPreset ? kHover : kPanel);
    Text(g, L"+", s * 1.2f, RectF(addBox_.x, addBox_.y, addBox_.w, addBox_.h), kText, Gdiplus::StringAlignmentCenter);
  }
  PaintGraph(g, 0);
  if (twoGraphs_) PaintGraph(g, 1);
  if (drag_ == Drag::kBox && moved_) {
    Gdiplus::SolidBrush fill(Color(40, 38, 128, 235));
    Gdiplus::Pen edge(kAccent, 1);
    const RectF box(std::min(pressX_, lastX_), std::min(pressY_, lastY_), std::fabs(lastX_ - pressX_), std::fabs(lastY_ - pressY_));
    g.FillRectangle(&fill, box);
    g.DrawRectangle(&edge, box);
  }
  if (fields_[0].w > 0) {
    for (int i = 0; i < 4; ++i) {
      const bool hot = (drag_ == Drag::kField ? grabbed_ : hot_) == Target{Hit::kField, i};
      Pill(g, fields_[i].x, fields_[i].y, fields_[i].w, fields_[i].h, 3 * s, hot ? kHover : kButton);
      Text(g, FieldText(i), s, RectF(fields_[i].x, fields_[i].y, fields_[i].w, fields_[i].h), kValue, Gdiplus::StringAlignmentCenter);
    }
  }
  std::wstring line = hint_;
  if (line.empty()) line = Help(hot_);
  if (line.empty()) {
    line = Shown().keys.size() < 2 ? L"Add another keyframe to ease between them."
           : selection_.size() > 1 ? std::to_wstring(selection_.size()) + L" keyframes selected."
                                   : L"Click a keyframe, or drag a round handle.";
  }
  Text(g, line, s, RectF(4 * s, height_ - kRow * s, width_ - 8 * s, kRow * s), problem_ && !hint_.empty() ? kWarn : kDim);
}

// ---- For tests

static POINT Middle(float x, float y, float w, float h) { return {lround(x + w / 2), lround(y + h / 2)}; }

POINT Editor::ButtonCenter(const wchar_t* label) {
  for (const std::vector<Item>* list : {&buttons_, &tabs_}) {
    for (const Item& i : *list) {
      if (i.label == label) return Middle(i.box.x, i.box.y, i.box.w, i.box.h);
    }
  }
  return {-1, -1};
}

POINT Editor::KeyCenter(int key) { return {lround(X(Ruler(Shown().keys[key].time))), lround(Y(0, Shown().keys[key].value))}; }

POINT Editor::HandleCenter(int key, Side side, int graph) {
  float x = -1, y = -1;
  HandlePlace(key, side, graph, x, y);
  return {lround(x), lround(y)};
}

POINT Editor::PresetCenter(int index) {
  const Box b = index < static_cast<int>(presetBoxes_.size()) ? presetBoxes_[index] : addBox_;
  return Middle(b.x, b.y, b.w, b.h);
}

}  // namespace albert_live
