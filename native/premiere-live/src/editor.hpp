#pragma once
// The easing graph: its state, drawing and mouse rules. Knows nothing about
// Premiere, so it can be tested on a plain bitmap.
#include "ease.hpp"
#include "path.hpp"

#include <windows.h>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace Gdiplus { class Graphics; }

namespace albert_live {

struct Track {
  const void* id = nullptr;
  std::wstring name;
  Curve native;
  Curve curve;  // What the graph shows and edits. See path.hpp.
  FrameSize frame;
  double rulerStart = 0, rulerRate = 1;  // Ruler time = start + rate * keyframe time.
  bool selectedRow = false;
};

struct EditorSettings {
  bool snap = true, presets = true, advanced = false;
};

// What the editor asks of its window. Texts returned are shown to the user.
struct EditorHost {
  virtual ~EditorHost() = default;
  virtual void Redraw() = 0;
  // Null when Premiere took it, or why not.
  virtual const wchar_t* Commit(const Track& track, const Curve& native) = 0;
  // Items with id 0 are separators. Returns the chosen id or 0.
  struct MenuItem { int id; std::wstring text; bool enabled; };
  virtual int Menu(const std::vector<MenuItem>& items, POINT at) = 0;
  virtual bool AskText(const wchar_t* title, std::wstring& text, POINT at) = 0;
  virtual bool SavePresets(const std::vector<Ease>& presets) = 0;
  virtual void SaveSettings(const EditorSettings& settings) = 0;
  virtual bool ExportPresets(const std::vector<Ease>& presets, bool& cancelled) = 0;
  virtual bool ImportPresets(std::vector<Ease>& presets, bool& cancelled) = 0;
};

enum MouseKeys { kShift = 1, kCtrl = 2, kAlt = 4 };

class Editor {
 public:
  explicit Editor(EditorHost& host) : host_(host) {}

  void Resize(int width, int height, float scale);
  void SetTime(double start, double end, double playhead);
  void SetTracks(std::vector<Track> tracks);
  void SetPresets(std::vector<Ease> mine) { mine_ = std::move(mine); }
  void SetSettings(const EditorSettings& s) { settings_ = s; }
  bool Busy() const { return drag_ != Drag::kNone; }

  void Paint(Gdiplus::Graphics& g);
  void Move(int x, int y, int keys);
  void Down(int x, int y, int keys);
  void Up(int x, int y, int keys);
  void DoubleClick(int x, int y, int keys);
  void RightClick(int x, int y);
  void MiddleDown(int x, int y);
  void Wheel(int x, int y, int delta);
  void Leave();
  void CancelDrag();
  bool OverHandle() const;
  bool OverField() const { return hot_.what == Hit::kField; }

  // For tests.
  const std::vector<Track>& tracks() const { return tracks_; }
  const std::set<int64_t>& selection() const { return selection_; }
  POINT ButtonCenter(const wchar_t* label);
  POINT KeyCenter(int key);
  POINT HandleCenter(int key, Side side, int graph);
  POINT PresetCenter(int index);
  const std::wstring& hint() const { return hint_; }

 private:
  struct Box {
    float x = 0, y = 0, w = 0, h = 0;
    bool Has(float px, float py) const { return px >= x && px < x + w && py >= y && py < y + h; }
  };
  struct Item { Box box; std::wstring label; int id; bool on, enabled; };
  enum Button { kEasy, kEaseIn, kEaseOut, kLinearKey, kHoldKey, kJoin, kSnap, kFit, kCopy, kPaste, kPresets, kAdvanced, kStraight };
  enum class Drag { kNone, kPress, kHandle, kPoint, kBox, kField, kPan };
  enum class Hit { kNone, kTab, kButton, kPreset, kAddPreset, kField, kHandle, kKey, kCurve, kGraph };
  struct Target {
    Hit what = Hit::kNone;
    int index = -1, side = 0, graph = 0;
    bool operator==(const Target& o) const { return what == o.what && index == o.index && side == o.side && graph == o.graph; }
  };
  struct Range { double low = 0, high = 1; bool fitted = true; };

  Track* Current() { return current_ >= 0 && current_ < static_cast<int>(tracks_.size()) ? &tracks_[current_] : nullptr; }
  Curve& Shown() { return Current()->curve; }
  void Layout();
  float Width(const std::wstring& text);
  Target Find(float x, float y);
  std::vector<int> Selected();
  bool IsSelected(int key);
  bool HandleVisible(int key, int side);
  bool HandlePlace(int key, int side, int graph, float& x, float& y);
  double Ruler(int64_t time);
  int64_t KeyTime(double ruler);
  float X(double ruler) const;
  double TimeAt(float x) const;
  float Y(int graph, double value) const;
  double ValueAt(int graph, float y) const;
  void Fit(bool force);
  void Press(int button);
  void Edit(int button, std::vector<int> keys);
  void ToggleStraight();
  void DragHandle(float x, float y, int keys);
  void DragPoint(float x, float y, int keys);
  void DragField(float x, int keys);
  void SetSide(int key, int side, double influence, double velocity, bool alone);
  void Finish(Curve edited);
  void FinishNative(const Curve& native);
  void UsePreset(int index);
  void SavePreset(POINT at);
  void PresetMenu(int index, POINT at);
  void KeyMenu(const Target& target, POINT at);
  void AddPoint(int64_t time);
  void RemovePoints(bool all, int only);
  int PreviousKey(int key);
  int FollowingKey(int key);
  std::vector<std::pair<int, int>> PairsToEase();
  const Ease* PresetAt(int index);
  int FieldKey();
  std::wstring FieldText(int field);
  void TypeField(int field, POINT at);
  void Say(const std::wstring& text, bool problem = false);
  std::wstring Help(const Target& t);
  void PaintGraph(Gdiplus::Graphics& g, int graph);
  void PaintPreset(Gdiplus::Graphics& g, const Box& box, const Ease& e, bool hot);

  EditorHost& host_;
  EditorSettings settings_;
  std::vector<Track> tracks_;
  std::vector<Ease> mine_;
  int current_ = -1;
  const void* currentId_ = nullptr;
  std::set<int64_t> selection_;
  std::map<const void*, Curve> bends_;  // Paths straightened here, to bring back.

  int width_ = 0, height_ = 0;
  float scale_ = 1;
  double start_ = 0, end_ = 1, playhead_ = -1;
  Range ranges_[2];
  std::vector<Item> tabs_, buttons_;
  std::vector<Box> presetBoxes_;
  Box addBox_, fields_[4], graphs_[2];
  bool presetsFit_ = true, twoGraphs_ = true;
  std::map<std::wstring, float> widths_;
  float widthScale_ = 0;

  bool copied_ = false;
  Key copy_;
  double copyShare_[2] = {0, 0};  // Velocity as a share of the straight speed.

  Target hot_;
  Drag drag_ = Drag::kNone;
  Target grabbed_;
  float pressX_ = 0, pressY_ = 0, grabX_ = 0, grabY_ = 0, lastX_ = 0, lastY_ = 0;
  bool moved_ = false;
  Curve before_;
  Range grabRange_;
  double fieldInfluence_ = 0, fieldVelocity_ = 0;
  std::set<int64_t> boxStart_;
  std::wstring hint_;
  bool problem_ = false;
};

}  // namespace albert_live
