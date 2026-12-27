#pragma once
// Named eases: the shape between two keyframes, free of their time and values.
#include "curve.hpp"

#include <string>
#include <vector>

namespace albert_live {

// `time` and `value` run from 0 at the first keyframe to 1 at the second.
// Velocities are in those units too.
struct EaseNode {
  double time = 0, value = 0;
  double influence[2] = {kEaseInfluence, kEaseInfluence};
  double velocity[2] = {0, 0};
};

struct Ease {
  std::wstring name;
  std::vector<EaseNode> nodes;  // At least the two ends.
};

const std::vector<Ease>& StandardEases();
bool ValidEaseShape(const Ease& e);

// `left` and `right` are the user's keyframes around the segment.
bool CaptureEase(const Curve& c, int left, int right, Ease& out);
// Returns null, or why it cannot be applied. Updates `right`.
const wchar_t* ApplyEase(Curve& c, int left, int& right, const Ease& e);
// A curve from (0,0) to (1,1), one second long, to draw the ease with.
Curve EasePreview(const Ease& e);

constexpr size_t kMaxPresets = 200;
std::string WritePresets(const std::vector<Ease>& presets);
bool ReadPresets(const std::string& json, std::vector<Ease>& out);

}  // namespace albert_live
