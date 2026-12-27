#include "path.hpp"

#include <algorithm>
#include <cmath>
#include <vector>

namespace albert_live {

static Key Scaled(const Key& k, FrameSize f) {
  Key s = k;
  const double w = f.width > 0 && f.height > 0 ? f.width : 1, h = f.width > 0 && f.height > 0 ? f.height : 1;
  s.x *= w; s.y *= h;
  s.tangent[0] *= w; s.tangent[1] *= h; s.tangent[2] *= w; s.tangent[3] *= h;
  return s;
}

static bool SegmentStraight(const Key& a, const Key& b) {
  const double size = std::fabs(b.x - a.x) + std::fabs(b.y - a.y);
  double bend = 0;
  if (a.spatialMode == kBezier) bend += std::fabs(a.tangent[2] * (b.y - a.y) - a.tangent[3] * (b.x - a.x));
  if (b.spatialMode == kBezier) bend += std::fabs(b.tangent[0] * (b.y - a.y) - b.tangent[1] * (b.x - a.x));
  return bend <= 1e-9 * std::max(size, 1e-6);
}

bool PathIsStraight(const Curve& c) {
  for (size_t i = 0; i + 1 < c.keys.size(); ++i) {
    if (!SegmentStraight(c.keys[i], c.keys[i + 1])) return false;
  }
  return true;
}

void StraightenPath(Curve& c) {
  for (Key& k : c.keys) {
    k.spatialMode = kLinear;
    k.spatialFlags = 0;
    for (double& t : k.tangent) t = 0;
  }
}

bool RoundPath(Curve& c) {
  std::vector<Key*> stops;
  for (Key& k : c.keys) {
    if (k.kind != kUserKey) return false;
    stops.push_back(&k);
  }
  bool rounded = false;
  for (size_t i = 1; i + 1 < stops.size(); ++i) {
    const Key &a = *stops[i - 1], &b = *stops[i + 1];
    Key& k = *stops[i];
    const double cross = (k.x - a.x) * (b.y - k.y) - (k.y - a.y) * (b.x - k.x);
    if (std::fabs(cross) < 1e-9) continue;
    k.spatialMode = kBezier;
    k.tangent[2] = (b.x - a.x) / 6;
    k.tangent[3] = (b.y - a.y) / 6;
    k.tangent[0] = -k.tangent[2];
    k.tangent[1] = -k.tangent[3];
    rounded = true;
  }
  return rounded;
}

static int NextStop(const Curve& c, int from) {
  int i = from + 1;
  while (i < static_cast<int>(c.keys.size()) && c.keys[i].kind != kUserKey) ++i;
  return i;
}

Curve PathToGraph(const Curve& native, FrameSize frame) {
  Curve out = native;
  out.point = false;
  const int count = static_cast<int>(native.keys.size());
  if (!count) return out;
  out.keys[0].value = 0;
  for (int a = 0; a + 1 < count;) {
    int b = std::min(NextStop(native, a), count - 1);
    const Key &from = native.keys[a], &to = native.keys[b];
    const double dx = to.x - from.x, dy = to.y - from.y, square = dx * dx + dy * dy;
    bool straight = square > 0;
    for (int i = a; i < b; ++i) straight &= SegmentStraight(native.keys[i], native.keys[i + 1]);
    for (int i = a + 1; i <= b; ++i) {
      const Key& k = native.keys[i];
      if (straight) {
        const double part = i == b ? 1 : ((k.x - from.x) * dx + (k.y - from.y) * dy) / square;
        out.keys[i].value = out.keys[a].value + part * PathLength(Scaled(from, frame), Scaled(to, frame));
      } else {
        out.keys[i].value = out.keys[i - 1].value + PathLength(Scaled(native.keys[i - 1], frame), Scaled(k, frame));
      }
      const double length = PathLength(native.keys[i - 1], k);
      const double ratio = length > 0 ? (out.keys[i].value - out.keys[i - 1].value) / length : 0;
      out.keys[i - 1].velocity[kOut] = native.keys[i - 1].velocity[kOut] * ratio;
      out.keys[i].velocity[kIn] = k.velocity[kIn] * ratio;
    }
    a = b;
  }
  // Peaks exist only because the path cannot run backwards. Show one ease again.
  for (int i = 1; i + 1 < static_cast<int>(out.keys.size()); ++i) {
    if (out.keys[i].kind != kPeak) continue;
    int end = i;
    while (end + 1 < static_cast<int>(out.keys.size()) && out.keys[end].kind == kPeak) ++end;
    if (!JoinTurns(out, i - 1, end)) {
      for (int j = i; j < end; ++j) out.keys[j].kind = kPoint;
      i = end;
    }
  }
  return out;
}

const wchar_t* GraphToPath(const Curve& graph, Curve& native) {
  Curve c = graph;
  for (int i = static_cast<int>(c.keys.size()) - 2; i >= 0; --i) {
    if (!SplitTurns(c, i)) return L"Not enough time between these keyframes.";
  }
  const int count = static_cast<int>(c.keys.size());
  for (int a = 0; a + 1 < count;) {
    const int b = NextStop(c, a);
    if (b >= count) return L"The last keyframe is missing.";
    const Key &from = c.keys[a], &to = c.keys[b];
    if (b > a + 1) {
      if (!SegmentStraight(from, to)) return L"The motion path bends here. Turn on Straight path first.";
      if (to.value == from.value) return L"Both keyframes have the same value: nothing to ease.";
      for (int i = a + 1; i < b; ++i) {
        const double part = (c.keys[i].value - from.value) / (to.value - from.value);
        c.keys[i].x = from.x + (to.x - from.x) * part;
        c.keys[i].y = from.y + (to.y - from.y) * part;
      }
      // Its tangents, if any, follow the line. The pieces need none.
      for (int i = a; i <= b; ++i) {
        double* t = c.keys[i].tangent;
        if (i > a) t[0] = t[1] = 0;
        if (i < b) t[2] = t[3] = 0;
      }
    }
    a = b;
  }
  Curve out = c;
  out.point = true;
  if (count) out.keys[0].value = 0;
  for (int i = 1; i < count; ++i) {
    const double length = PathLength(c.keys[i - 1], c.keys[i]);
    out.keys[i].value = out.keys[i - 1].value + length;
    const double shown = c.keys[i].value - c.keys[i - 1].value;
    const double ratio = shown != 0 ? length / shown : 0;
    out.keys[i - 1].velocity[kOut] = std::max(0.0, c.keys[i - 1].velocity[kOut] * ratio);
    out.keys[i].velocity[kIn] = std::max(0.0, c.keys[i].velocity[kIn] * ratio);
  }
  native = out;
  return nullptr;
}

}  // namespace albert_live
