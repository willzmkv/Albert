#pragma once
// Premiere's Effect Controls panel: where it is on screen, which animated
// properties it lists, and the button that opens Albert's graph in it.
#include "abi.hpp"
#include "builds.hpp"

#include <vector>

namespace albert_live {

// The keyframe area of the panel, in pixels of `window`.
struct PanelArea {
  HWND window = nullptr;
  RECT rect = {};
  float scale = 1;
  double start = 0, end = 0;  // Visible time, in seconds.
  double playhead = -1;       // Negative when the panel shows none.
};

// One animated property listed in the panel. `param` is retained.
struct PanelRow {
  InterfaceRef param = {};
  void* control = nullptr;  // Valid only while the panel keeps its rows.
  bool selected = false;
};

struct PanelEvents {
  // Called about 30 times a second while the graph is open. A null area means
  // the graph must hide now.
  void (*tick)(const PanelArea* area);
};

bool InstallPanel(uint8_t* base, const PremiereBuild* build, DWORD mainThread, const PanelEvents& events);
const char* PanelStatus();

// All of these run on Premiere's main thread.
void ShowGraph(bool on);
bool GraphShown();
std::vector<PanelRow> ListRows();
void FreeRows(std::vector<PanelRow>& rows);
// Time of a keyframe as the panel's ruler shows it. False when it cannot tell.
bool RulerTime(const PanelRow& row, int64_t keyTime, double& seconds);
// Size of the frame a motion path runs in.
bool FrameOf(const PanelRow& row, int& width, int& height);

}  // namespace albert_live
