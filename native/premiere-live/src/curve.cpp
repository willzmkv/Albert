#include "curve.hpp"

#include <algorithm>
#include <cmath>

namespace albert_live {

static bool HasKey(const Curve& c, int i) { return i >= 0 && i < static_cast<int>(c.keys.size()); }
static bool HasSegment(const Curve& c, int left) { return HasKey(c, left) && HasKey(c, left + 1); }
static int SegmentOf(int key, int side) { return side == kIn ? key - 1 : key; }
static double Seconds(int64_t ticks) { return static_cast<double>(ticks) / kTicksPerSecond; }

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
  if (c.keys[key].mode == kBezier || SegmentIsBezier(c, left)) {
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

}  // namespace albert_live
