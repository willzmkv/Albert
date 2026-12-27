#pragma once
// Motion paths. Premiere stores the speed along the path, always positive, in
// fractions of the frame. The graph edits a signed distance in pixels, so that a
// path can overshoot like any other value.
#include "curve.hpp"

namespace albert_live {

struct FrameSize { double width = 0, height = 0; };  // Zero when unknown: fractions stay.

Curve PathToGraph(const Curve& native, FrameSize frame);
// Returns null, or why the path cannot do that.
const wchar_t* GraphToPath(const Curve& graph, Curve& native);

bool PathIsStraight(const Curve& c);
void StraightenPath(Curve& c);
// Rounds the corners the way Premiere does for new keyframes. False if there are none.
bool RoundPath(Curve& c);

}  // namespace albert_live
