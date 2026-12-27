#pragma once
// Assets dragged from Albert's panel into Premiere.
//
// A panel lives in another process and can only offer what a web page offers,
// which the timeline refuses. Premiere's Media Browser and Graphics Templates
// panels instead offer private formats that hold pointers into Premiere, and
// the timeline answers with the clip at its real length. This module presents
// Albert's drag to Premiere in those formats.
#include "builds.hpp"

#include <windows.h>

namespace albert_live {

bool InstallDrag(uint8_t* base, const PremiereBuild* build, DWORD mainThread);

}  // namespace albert_live
