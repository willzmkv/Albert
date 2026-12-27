#include "curve.hpp"

#include <algorithm>
#include <cmath>
#include <string.h>

namespace albert_live {

static bool HasKey(const Curve& c, int i) { return i >= 0 && i < static_cast<int>(c.keys.size()); }
static bool HasSegment(const Curve& c, int left) { return HasKey(c, left) && HasKey(c, left + 1); }
static int SegmentOf(int key, int side) { return side == kIn ? key - 1 : key; }
double Seconds(int64_t ticks) { return static_cast<double>(ticks) / kTicksPerSecond; }

static constexpr uint64_t kPeakMark = 0xa1b1, kPointMark = 0xa1b2;

int KindOf(const Key& k) {
  uint64_t bits[2];
  memcpy(bits, k.influence, sizeof bits);
  const uint64_t mark = bits[0] & 0xffff;
  if (mark != (bits[1] & 0xffff)) return kUserKey;
  return mark == kPeakMark ? kPeak : mark == kPointMark ? kPoint : kUserKey;
}

void MarkKind(Key& k) {
  if (k.kind == kUserKey) return;
  for (double& influence : k.influence) {
    uint64_t bits;
    memcpy(&bits, &influence, sizeof bits);
    bits = (bits & ~0xffffull) | (k.kind == kPeak ? kPeakMark : kPointMark);
    memcpy(&influence, &bits, sizeof bits);
  }
}

double SavableVelocity(double velocity) {
  if (std::fabs(velocity) < 1e-9) return 0;
  return std::fmod(velocity, 10.0) == 0 ? velocity * (1 + 1.2e-13) : velocity;
}

// Spatial tangents are offsets from the key: [0,1] arriving, [2,3] leaving.
double PathLength(const Key& a, const Key& b) {
  const double x1 = a.spatialMode == kBezier ? a.tangent[2] : 0, y1 = a.spatialMode == kBezier ? a.tangent[3] : 0;
  const double x2 = b.spatialMode == kBezier ? b.tangent[0] : 0, y2 = b.spatialMode == kBezier ? b.tangent[1] : 0;
  const double dx = b.x - a.x, dy = b.y - a.y;
  if (x1 == 0 && y1 == 0 && x2 == 0 && y2 == 0) return std::hypot(dx, dy);
  // Derivative control vectors of the cubic, integrated with Gauss-Legendre.
  const double ax = 3 * x1, ay = 3 * y1, cx = -3 * x2, cy = -3 * y2;
  const double bx = 3 * dx - ax - cx, by = 3 * dy - ay - cy;
  static const double node[4] = {0.1834346424956498, 0.5255324099163290, 0.7966664774136267, 0.9602898564975363};
  static const double weight[4] = {0.3626837833783620, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763};
  constexpr int kParts = 8;
  double total = 0;
  for (int part = 0; part < kParts; ++part) {
    for (int n = 0; n < 8; ++n) {
      const double g = n < 4 ? node[n] : -node[n - 4];
      const double t = (part + (g + 1) / 2) / kParts, u = 1 - t;
      total += weight[n % 4] * std::hypot(ax * u * u + 2 * bx * u * t + cx * t * t, ay * u * u + 2 * by * u * t + cy * t * t);
    }
  }
  return total / (2 * kParts);
}

double Slope(const Curve& c, int left) {
  if (!HasSegment(c, left)) return 0;
  const double dt = Seconds(c.keys[left + 1].time - c.keys[left].time);
  return dt > 0 ? (c.keys[left + 1].value - c.keys[left].value) / dt : 0;
}

bool SegmentIsBezier(const Curve& c, int left) {
  if (!HasSegment(c, left) || c.keys[left].mode == kHold) return false;
  return c.keys[left].mode == kBezier || c.keys[left + 1].mode == kBezier;
}

void ReadHandle(const Curve& c, int key, Side side, double& influence, double& velocity) {
  influence = kLinearInfluence;
  velocity = 0;
  if (!HasKey(c, key)) return;
  const int left = SegmentOf(key, side);
  if (c.keys[key].mode == kHold && side == kIn && SegmentIsBezier(c, left)) {
    influence = 0;  // Premiere ignores what a hold keyframe stores for its arrival.
  } else if (c.keys[key].mode == kBezier || SegmentIsBezier(c, left)) {
    influence = c.keys[key].influence[side];
    velocity = c.keys[key].velocity[side];
  } else if (!(c.keys[key].mode == kHold && side == kOut)) {
    velocity = Slope(c, left);
  }
}

static void StraightHandle(Curve& c, int key, int side) {
  c.keys[key].influence[side] = kLinearInfluence;
  c.keys[key].velocity[side] = Slope(c, SegmentOf(key, side));
}

// Turning one key into bezier also gives its linear neighbours meaning: their
// facing handles must describe the straight line that was there before.
bool MakeBezier(Curve& c, int key, bool in, bool out) {
  if (!HasKey(c, key)) return false;
  Key& k = c.keys[key];
  if (k.mode != kBezier) {
    if (k.mode == kHold && in && !out) return false;
    for (int side = kIn; side <= kOut; ++side) {
      const int left = SegmentOf(key, side);
      if (!HasSegment(c, left)) continue;
      if (!SegmentIsBezier(c, left)) {
        StraightHandle(c, key, side);
        const int other = side == kIn ? key - 1 : key + 1;
        if (c.keys[other].mode == kLinear) StraightHandle(c, other, 1 - side);
      }
    }
    k.mode = kBezier;
  }
  k.flags &= ~7;
  return true;
}

bool SetHandle(Curve& c, int key, Side side, double influence, double velocity) {
  if (!std::isfinite(influence) || !std::isfinite(velocity)) return false;
  if (!MakeBezier(c, key, side == kIn, side == kOut)) return false;
  const double clamped = std::clamp(influence, kMinInfluence, 1.0);
  if (c.point) {
    // Along a path the speed never reverses, and one handle cannot overrun it.
    velocity = std::clamp(velocity, 0.0, std::max(0.0, Slope(c, SegmentOf(key, side)) / clamped));
  }
  c.keys[key].influence[side] = clamped;
  c.keys[key].velocity[side] = velocity;
  return true;
}

bool EasyEase(Curve& c, int key, bool in, bool out) {
  if ((!in && !out) || !MakeBezier(c, key, in, out)) return false;
  for (int side = kIn; side <= kOut; ++side) {
    if (side == kIn ? !in : !out) continue;
    c.keys[key].influence[side] = kEaseInfluence;
    c.keys[key].velocity[side] = 0;
  }
  return true;
}

bool MakeLinear(Curve& c, int key) {
  if (!HasKey(c, key)) return false;
  c.keys[key].mode = kLinear;
  c.keys[key].flags &= ~7;
  for (int side = kIn; side <= kOut; ++side) {
    if (HasSegment(c, SegmentOf(key, side))) StraightHandle(c, key, side);
  }
  return true;
}

bool MakeHold(Curve& c, int key) {
  if (!HasKey(c, key)) return false;
  c.keys[key].mode = kHold;
  c.keys[key].flags &= ~7;
  return true;
}

bool JoinHandles(Curve& c, int key) {
  if (key < 1 || !HasKey(c, key + 1) || !MakeBezier(c, key, true, true)) return false;
  double* v = c.keys[key].velocity;
  v[kIn] = v[kOut] = (v[kIn] + v[kOut]) / 2;
  return true;
}

static int SegmentAt(const Curve& c, int64_t time) {
  int left = 0;
  while (left + 2 < static_cast<int>(c.keys.size()) && c.keys[left + 1].time <= time) ++left;
  return left;
}

struct Segment {
  double dt, x1, x2, y0, y1, y2, y3;
  double X(double s) const { const double u = 1 - s; return 3 * u * u * s * x1 + 3 * u * s * s * x2 + s * s * s; }
  double Y(double s) const { const double u = 1 - s; return u * u * u * y0 + 3 * u * u * s * y1 + 3 * u * s * s * y2 + s * s * s * y3; }
  double Dx(double s) const { const double u = 1 - s; return 3 * u * u * x1 + 6 * u * s * (x2 - x1) + 3 * s * s * (1 - x2); }
  double Dy(double s) const { const double u = 1 - s; return 3 * u * u * (y1 - y0) + 6 * u * s * (y2 - y1) + 3 * s * s * (y3 - y2); }
};

static Segment BuildSegment(const Curve& c, int left) {
  const Key &a = c.keys[left], &b = c.keys[left + 1];
  const double dt = Seconds(b.time - a.time);
  double io, vo, ii, vi;
  ReadHandle(c, left, kOut, io, vo);
  ReadHandle(c, left + 1, kIn, ii, vi);
  return {dt, io, 1 - ii, a.value, a.value + vo * io * dt, b.value - vi * ii * dt, b.value};
}

static double Solve(const Segment& s, double x) {
  double lo = 0, hi = 1;
  for (int i = 0; i < 60; ++i) {
    const double mid = (lo + hi) / 2;
    (s.X(mid) < x ? lo : hi) = mid;
  }
  return (lo + hi) / 2;
}

double Evaluate(const Curve& c, int64_t time) {
  if (c.keys.empty()) return 0;
  if (time <= c.keys.front().time) return c.keys.front().value;
  if (time >= c.keys.back().time) return c.keys.back().value;
  const int left = SegmentAt(c, time);
  const Key &a = c.keys[left], &b = c.keys[left + 1];
  if (a.mode == kHold) return a.value;
  const double x = static_cast<double>(time - a.time) / static_cast<double>(b.time - a.time);
  if (!SegmentIsBezier(c, left)) return a.value + (b.value - a.value) * x;
  const Segment s = BuildSegment(c, left);
  return s.Y(Solve(s, x));
}

double SpeedAt(const Curve& c, int64_t time) {
  if (c.keys.size() < 2 || time < c.keys.front().time || time > c.keys.back().time) return 0;
  const int left = SegmentAt(c, time);
  if (c.keys[left].mode == kHold) return 0;
  if (!SegmentIsBezier(c, left)) return Slope(c, left);
  const Segment s = BuildSegment(c, left);
  if (s.dt <= 0) return 0;
  const double x = static_cast<double>(time - c.keys[left].time) / static_cast<double>(c.keys[left + 1].time - c.keys[left].time);
  const double u = std::clamp(Solve(s, x), 1e-6, 1 - 1e-6);
  const double dx = s.Dx(u);
  return dx > 1e-12 ? s.Dy(u) / (dx * s.dt) : 0;
}

// Cuts the segment at Bezier parameter `s`. Both halves keep the exact shape.
static int Split(Curve& c, int left, double s, int kind) {
  const Segment g = BuildSegment(c, left);
  const bool bezier = SegmentIsBezier(c, left);
  const double x = bezier ? g.X(s) : s;
  Key &a = c.keys[left], &b = c.keys[left + 1];
  Key mid;
  mid.time = a.time + llround(static_cast<double>(b.time - a.time) * x);
  if (mid.time <= a.time || mid.time >= b.time) return -1;
  mid.mode = kBezier;
  mid.kind = kind;
  if (!bezier) {
    const double slope = Slope(c, left);
    mid.value = a.value + (b.value - a.value) * x;
    mid.velocity[kIn] = mid.velocity[kOut] = slope;
    // The linear neighbours now face a bezier key, so their handles count.
    a.influence[kOut] = b.influence[kIn] = kLinearInfluence;
    a.velocity[kOut] = b.velocity[kIn] = slope;
  } else {
    const double u = 1 - s;
    const double l2 = 2 * u * s * g.x1 + s * s * g.x2;
    const double r1 = u * u * g.x1 + 2 * u * s * g.x2 + s * s, r2 = u * g.x2 + s;
    const double dx = g.Dx(s);
    mid.value = g.Y(s);
    mid.velocity[kIn] = mid.velocity[kOut] = dx > 1e-9 ? g.Dy(s) / (dx * g.dt) : 0;
    mid.influence[kIn] = std::clamp((x - l2) / x, kMinInfluence, 1.0);
    mid.influence[kOut] = std::clamp((r1 - x) / (1 - x), kMinInfluence, 1.0);
    double io, vo, ii, vi;
    ReadHandle(c, left, kOut, io, vo);
    ReadHandle(c, left + 1, kIn, ii, vi);
    a.influence[kOut] = std::clamp(s * g.x1 / x, kMinInfluence, 1.0);
    a.velocity[kOut] = vo;
    b.influence[kIn] = std::clamp((1 - r2) / (1 - x), kMinInfluence, 1.0);
    b.velocity[kIn] = vi;
  }
  c.keys.insert(c.keys.begin() + left + 1, mid);
  return left + 1;
}

int SplitAt(Curve& c, int64_t time, int kind) {
  if (c.keys.size() < 2 || time <= c.keys.front().time || time >= c.keys.back().time) return -1;
  const int left = SegmentAt(c, time);
  if (c.keys[left].mode == kHold) return -1;
  const double x = static_cast<double>(time - c.keys[left].time) / static_cast<double>(c.keys[left + 1].time - c.keys[left].time);
  return Split(c, left, SegmentIsBezier(c, left) ? Solve(BuildSegment(c, left), x) : x, kind);
}

void RemoveKeys(Curve& c, int from, int to) {
  if (from < to) c.keys.erase(c.keys.begin() + from, c.keys.begin() + to);
}

// Parameters where the value stops and turns back.
static int Turns(const Segment& g, double out[2]) {
  const double p = g.y1 - g.y0, q = g.y2 - g.y1, r = g.y3 - g.y2;
  const double a = p - 2 * q + r, b = 2 * (q - p), d = b * b - 4 * a * p;
  const double size = std::fabs(p) + std::fabs(q) + std::fabs(r);
  if (size <= 0) return 0;
  double roots[2];
  int n = 0, kept = 0;
  if (std::fabs(a) < 1e-12 * size) {
    if (std::fabs(b) > 1e-12 * size) roots[n++] = -p / b;
  } else if (d > 0) {
    const double k = -(b + std::copysign(std::sqrt(d), b)) / 2;
    roots[n++] = k / a;
    if (k != 0) roots[n++] = p / k;
  }
  if (n == 2 && roots[0] > roots[1]) std::swap(roots[0], roots[1]);
  for (int i = 0; i < n; ++i) {
    if (roots[i] > 1e-4 && roots[i] < 1 - 1e-4) out[kept++] = roots[i];
  }
  return kept;
}

void Reach(const Curve& c, int left, double& low, double& high) {
  low = std::min(c.keys[left].value, c.keys[left + 1].value);
  high = std::max(c.keys[left].value, c.keys[left + 1].value);
  if (!SegmentIsBezier(c, left)) return;
  const Segment g = BuildSegment(c, left);
  double at[2];
  for (int i = Turns(g, at) - 1; i >= 0; --i) {
    low = std::min(low, g.Y(at[i]));
    high = std::max(high, g.Y(at[i]));
  }
}

bool SplitTurns(Curve& c, int left) {
  if (!HasSegment(c, left) || !SegmentIsBezier(c, left)) return true;
  double at[2];
  const int n = Turns(BuildSegment(c, left), at);
  if (n == 2) at[0] /= at[1];  // The second cut comes first, so rescale the other.
  for (int i = n - 1; i >= 0; --i) {
    const int key = Split(c, left, at[i], kPeak);
    if (key < 0) return false;
    c.keys[key].velocity[kIn] = c.keys[key].velocity[kOut] = 0;
  }
  return true;
}

bool JoinTurns(Curve& c, int left, int right) {
  if (left < 0 || right <= left + 1 || right >= static_cast<int>(c.keys.size())) return false;
  Curve one;
  one.keys = {c.keys[left], c.keys[right]};
  Key &a = one.keys[0], &b = one.keys[1];
  a.mode = b.mode = kBezier;
  double low = a.value, high = a.value;
  for (int i = left; i <= right; ++i) {
    low = std::min(low, c.keys[i].value);
    high = std::max(high, c.keys[i].value);
  }
  const double range = high - low;
  if (range <= 0 || b.time <= a.time) return false;
  // The speeds at both ends are known. Only the two influences are missing:
  // find the pair whose curve turns where the peaks are.
  auto miss = [&](double out, double in) {
    a.influence[kOut] = out;
    b.influence[kIn] = in;
    const Segment g = BuildSegment(one, 0);
    double at[2], total = 0;
    const int n = Turns(g, at);
    if (n != right - left - 1) return 10.0 + std::fabs(static_cast<double>(n - (right - left - 1)));
    for (int i = 0; i < n; ++i) {
      const Key& peak = c.keys[left + 1 + i];
      const double x = static_cast<double>(peak.time - a.time) / static_cast<double>(b.time - a.time);
      const double dx = g.X(at[i]) - x, dy = (g.Y(at[i]) - peak.value) / range;
      total += dx * dx + dy * dy;
    }
    return total;
  };
  double bestOut = 0.5, bestIn = 0.5, best = 1e9;
  constexpr int kGrid = 32;
  for (int i = 1; i <= kGrid; ++i) {
    for (int j = 1; j <= kGrid; ++j) {
      const double m = miss(static_cast<double>(i) / kGrid, static_cast<double>(j) / kGrid);
      if (m < best) best = m, bestOut = static_cast<double>(i) / kGrid, bestIn = static_cast<double>(j) / kGrid;
    }
  }
  for (double step = 1.0 / kGrid; step > 1e-9;) {
    bool moved = false;
    for (int d = 0; d < 8; ++d) {
      static const int kX[8] = {1, -1, 0, 0, 1, 1, -1, -1}, kY[8] = {0, 0, 1, -1, 1, -1, 1, -1};
      const double out = std::clamp(bestOut + kX[d] * step, kMinInfluence, 1.0);
      const double in = std::clamp(bestIn + kY[d] * step, kMinInfluence, 1.0);
      const double m = miss(out, in);
      if (m < best) best = m, bestOut = out, bestIn = in, moved = true;
    }
    if (!moved) step /= 2;
  }
  if (best > 1e-4) return false;
  c.keys[left].influence[kOut] = bestOut;
  c.keys[right].influence[kIn] = bestIn;
  RemoveKeys(c, left + 1, right);
  return true;
}

}  // namespace albert_live
