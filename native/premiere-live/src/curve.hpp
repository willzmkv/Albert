#pragma once
// Curve model and easing rules. No Premiere or Windows calls: unit tested alone.
#include <stdint.h>
#include <vector>

namespace albert_live {

constexpr double kTicksPerSecond = 254016000000.0;
constexpr double kLinearInfluence = 1.0 / 6.0;
constexpr double kEaseInfluence = 1.0 / 3.0;
constexpr double kMinInfluence = 0.001;

enum Mode : int32_t { kLinear = 0, kHold = 4, kBezier = 5 };
enum Side : int { kIn = 0, kOut = 1 };

// Order matches what Premiere stores: index 0 arrives at the key, 1 leaves it.
struct Key {
  int64_t time = 0;
  int32_t mode = kLinear;
  int32_t flags = 0;
  double velocity[2] = {0, 0};
  double influence[2] = {kLinearInfluence, kLinearInfluence};
  double value = 0;  // For points: distance travelled along the path.
  double x = 0, y = 0;
  int32_t spatialMode = 0;
  int32_t spatialFlags = 0;
  double tangent[4] = {0, 0, 0, 0};
};

struct Curve {
  std::vector<Key> keys;
  bool point = false;
};

// Premiere drops the trailing zeros of a whole-number velocity when it saves:
// -20 comes back as -2. A shift of about one part in 10^13 avoids that.
double SavableVelocity(double velocity);

double PathLength(const Key& a, const Key& b);
double Slope(const Curve& c, int left);
bool SegmentIsBezier(const Curve& c, int left);
void ReadHandle(const Curve& c, int key, Side side, double& influence, double& velocity);
bool MakeBezier(Curve& c, int key, bool in, bool out);
bool SetHandle(Curve& c, int key, Side side, double influence, double velocity);
bool EasyEase(Curve& c, int key, bool in, bool out);
bool MakeLinear(Curve& c, int key);
bool MakeHold(Curve& c, int key);
bool JoinHandles(Curve& c, int key);
double Evaluate(const Curve& c, int64_t time);
double SpeedAt(const Curve& c, int64_t time);

}  // namespace albert_live
