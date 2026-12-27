// The graph's window inside Effect Controls, and what ties the editor to Premiere.
#include "graph.hpp"

#include "editor.hpp"
#include "keyframes.hpp"
#include "storage.hpp"

#include <windowsx.h>
#include <objidl.h>
#include <algorithm>
#include <gdiplus.h>
#include <string.h>

namespace albert_live {

namespace {

constexpr UINT kMenuMessage = WM_APP + 77;
constexpr ULONGLONG kLeastWait = 250;

HWND gWindow = nullptr;
std::vector<PanelRow> gRows;
ULONGLONG gNextRead = 0;
bool gModal = false;

HINSTANCE Self() {
  HMODULE self = nullptr;
  GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, reinterpret_cast<LPCWSTR>(&Self), &self);
  return self;
}

HWND Top() { return GetAncestor(gWindow, GA_ROOT); }

int Keys() {
  return (GetKeyState(VK_SHIFT) < 0 ? kShift : 0) | (GetKeyState(VK_CONTROL) < 0 ? kCtrl : 0) | (GetKeyState(VK_MENU) < 0 ? kAlt : 0);
}

void Reload();

// ---- A small box that asks for one line of text. It is a window of its own, so
// Premiere's single-letter shortcuts do not swallow the typing.
struct Question { HWND edit; bool done, accepted; };

LRESULT CALLBACK AskProc(HWND window, UINT message, WPARAM w, LPARAM l) {
  auto* q = reinterpret_cast<Question*>(GetWindowLongPtrW(window, GWLP_USERDATA));
  if (message == WM_COMMAND && q && (LOWORD(w) == IDOK || LOWORD(w) == IDCANCEL)) {
    q->accepted = LOWORD(w) == IDOK;
    q->done = true;
    return 0;
  }
  if (message == WM_CLOSE && q) {
    q->done = true;
    return 0;
  }
  return DefWindowProcW(window, message, w, l);
}

bool Ask(const wchar_t* title, std::wstring& text, POINT at) {
  static const ATOM kind = [] {
    WNDCLASSW c = {};
    c.lpfnWndProc = AskProc;
    c.hInstance = Self();
    c.hCursor = LoadCursorW(nullptr, reinterpret_cast<LPCWSTR>(IDC_ARROW));
    c.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_BTNFACE + 1);
    c.lpszClassName = L"AlbertAsk";
    return RegisterClassW(&c);
  }();
  if (!kind || gModal) return false;
  ClientToScreen(gWindow, &at);
  HWND owner = Top();
  RECT size = {0, 0, 280, 78};
  AdjustWindowRectEx(&size, WS_POPUP | WS_CAPTION | WS_SYSMENU, FALSE, WS_EX_DLGMODALFRAME);
  const int width = size.right - size.left, height = size.bottom - size.top;
  RECT work = {0, 0, 1920, 1080};
  MONITORINFO monitor = {};
  monitor.cbSize = sizeof monitor;
  if (GetMonitorInfoW(MonitorFromPoint(at, MONITOR_DEFAULTTONEAREST), &monitor)) work = monitor.rcWork;
  const int x = std::max<int>(work.left, std::min<int>(at.x, work.right - width)), y = std::max<int>(work.top, std::min<int>(at.y, work.bottom - height));
  HWND box = CreateWindowExW(WS_EX_DLGMODALFRAME, L"AlbertAsk", title, WS_POPUP | WS_CAPTION | WS_SYSMENU, x, y, width, height, owner, nullptr, Self(), nullptr);
  if (!box) return false;
  Question q = {};
  auto child = [&](const wchar_t* type, const wchar_t* label, DWORD style, int cx, int cy, int cw, int ch, int id) {
    HWND c = CreateWindowExW(0, type, label, WS_CHILD | WS_VISIBLE | WS_TABSTOP | style, cx, cy, cw, ch, box, reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), Self(), nullptr);
    SendMessageW(c, WM_SETFONT, reinterpret_cast<WPARAM>(GetStockObject(DEFAULT_GUI_FONT)), TRUE);
    return c;
  };
  q.edit = child(L"EDIT", text.c_str(), WS_BORDER | ES_AUTOHSCROLL, 10, 12, 260, 22, 100);
  child(L"BUTTON", L"OK", BS_DEFPUSHBUTTON, 114, 44, 74, 24, IDOK);
  child(L"BUTTON", L"Cancel", BS_PUSHBUTTON, 196, 44, 74, 24, IDCANCEL);
  SendMessageW(q.edit, EM_LIMITTEXT, 60, 0);
  SendMessageW(q.edit, EM_SETSEL, 0, -1);
  SetWindowLongPtrW(box, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(&q));
  gModal = true;
  EnableWindow(owner, FALSE);
  ShowWindow(box, SW_SHOW);
  SetFocus(q.edit);
  MSG m;
  while (!q.done) {
    const BOOL got = GetMessageW(&m, nullptr, 0, 0);
    if (got <= 0) {
      if (got == 0) PostQuitMessage(static_cast<int>(m.wParam));
      break;
    }
    if (IsDialogMessageW(box, &m)) continue;
    TranslateMessage(&m);
    DispatchMessageW(&m);
  }
  if (q.accepted) {
    wchar_t typed[64] = L"";
    GetWindowTextW(q.edit, typed, 64);
    text = typed;
  }
  EnableWindow(owner, TRUE);
  SetForegroundWindow(owner);
  DestroyWindow(box);
  gModal = false;
  return q.accepted;
}

bool PickFile(bool save, std::wstring& path, bool& cancelled) {
  wchar_t name[MAX_PATH] = L"";
  if (save) wcscpy(name, L"Albert presets.json");
  OPENFILENAMEW o = {};
  o.lStructSize = sizeof o;
  o.hwndOwner = Top();
  o.lpstrFilter = L"Presets (*.json)\0*.json\0";
  o.lpstrFile = name;
  o.nMaxFile = MAX_PATH;
  o.lpstrDefExt = L"json";
  o.Flags = OFN_NOCHANGEDIR | OFN_HIDEREADONLY | (save ? OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST : OFN_FILEMUSTEXIST);
  gModal = true;
  const bool chosen = save ? GetSaveFileNameW(&o) : GetOpenFileNameW(&o);
  gModal = false;
  cancelled = !chosen;
  path = name;
  return chosen;
}

struct Host : EditorHost {
  void Redraw() override {
    if (gWindow) InvalidateRect(gWindow, nullptr, FALSE);
  }

  const wchar_t* Commit(const Track& track, const Curve& native) override {
    for (const PanelRow& row : gRows) {
      if (row.param.iface != track.id) continue;
      const char* error = CommitCurve(row.param, track.native, native);
      Reload();
      if (!error) return nullptr;
      return strstr(error, "changed meanwhile") || strstr(error, "is missing")
                 ? L"The keyframes changed in Premiere meanwhile. Nothing was applied: try again."
                 : L"Premiere refused the change. Nothing was applied.";
    }
    return L"This property is no longer in Effect Controls.";
  }

  int Menu(const std::vector<MenuItem>& items, POINT at) override {
    HMENU menu = CreatePopupMenu();
    if (!menu) return 0;
    for (const MenuItem& i : items) AppendMenuW(menu, i.id ? MF_STRING | (i.enabled ? 0 : MF_GRAYED) : MF_SEPARATOR, i.id, i.text.c_str());
    ClientToScreen(gWindow, &at);
    gModal = true;
    const int chosen = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, at.x, at.y, 0, gWindow, nullptr);
    gModal = false;
    DestroyMenu(menu);
    return chosen;
  }

  bool AskText(const wchar_t* title, std::wstring& text, POINT at) override { return Ask(title, text, at); }
  bool SavePresets(const std::vector<Ease>& presets) override { return SaveFile(PresetFile(), WritePresets(presets)); }

  void SaveSettings(const EditorSettings& s) override {
    std::string text = "snap=0\npresets=0\nadvanced=0\n";
    text[5] += s.snap;
    text[15] += s.presets;
    text[26] += s.advanced;
    SaveFile(SettingsFile(), text);
  }

  bool ExportPresets(const std::vector<Ease>& presets, bool& cancelled) override {
    std::wstring path;
    return PickFile(true, path, cancelled) && SaveFile(path, WritePresets(presets));
  }

  bool ImportPresets(std::vector<Ease>& presets, bool& cancelled) override {
    std::wstring path;
    std::string text;
    return PickFile(false, path, cancelled) && LoadFile(path, text) && ReadPresets(text, presets) && !presets.empty();
  }
};

Host gHost;
Editor gEditor(gHost);

bool SetOf(const std::string& text, const char* name, bool otherwise) {
  const size_t at = text.find(name);
  return at == std::string::npos ? otherwise : text[at + strlen(name)] == '1';
}

void LoadSaved() {
  std::string text;
  std::vector<Ease> presets;
  if (LoadFile(PresetFile(), text)) {
    if (ReadPresets(text, presets)) gEditor.SetPresets(presets);
    else MoveFileExW(PresetFile().c_str(), (PresetFile() + L".broken").c_str(), MOVEFILE_REPLACE_EXISTING);
  }
  text.clear();
  LoadFile(SettingsFile(), text);
  EditorSettings s;
  s.snap = SetOf(text, "snap=", s.snap);
  s.presets = SetOf(text, "presets=", s.presets);
  s.advanced = SetOf(text, "advanced=", s.advanced);
  gEditor.SetSettings(s);
}

void Reload() {
  if (gEditor.Busy()) return;
  const ULONGLONG began = GetTickCount64();
  std::vector<PanelRow> rows = ListRows();
  std::vector<Track> tracks;
  for (const PanelRow& row : rows) {
    Track t;
    if (ReadCurve(row.param, t.native)) continue;
    t.id = row.param.iface;
    t.name = PropertyName(row.param);
    t.selectedRow = row.selected;
    const std::vector<Key>& keys = t.native.keys;
    double first = 0, last = 0;
    if (!RulerTime(row, keys.front().time, first) || !RulerTime(row, keys.back().time, last)) continue;
    const double span = Seconds(keys.back().time - keys.front().time);
    t.rulerRate = span > 0 && last > first ? (last - first) / span : 1;
    t.rulerStart = first - t.rulerRate * Seconds(keys.front().time);
    if (t.native.point) {
      int width = 0, height = 0;
      if (FrameOf(row, width, height)) t.frame = {static_cast<double>(width), static_cast<double>(height)};
      t.curve = PathToGraph(t.native, t.frame);
    } else {
      t.curve = t.native;
    }
    tracks.push_back(t);
  }
  FreeRows(gRows);
  gRows = rows;
  gEditor.SetTracks(tracks);
  const ULONGLONG now = GetTickCount64();
  gNextRead = now + std::max(kLeastWait, (now - began) * 25);
}

void Paint(HWND window, HDC dc) {
  RECT r;
  GetClientRect(window, &r);
  if (r.right < 1 || r.bottom < 1) return;
  HDC memory = CreateCompatibleDC(dc);
  HBITMAP bitmap = CreateCompatibleBitmap(dc, r.right, r.bottom);
  HGDIOBJ old = SelectObject(memory, bitmap);
  {
    Gdiplus::Graphics g(memory);
    gEditor.Paint(g);
  }
  BitBlt(dc, 0, 0, r.right, r.bottom, memory, 0, 0, SRCCOPY);
  SelectObject(memory, old);
  DeleteObject(bitmap);
  DeleteDC(memory);
}

LRESULT CALLBACK Procedure(HWND window, UINT message, WPARAM w, LPARAM l) {
  const int x = GET_X_LPARAM(l), y = GET_Y_LPARAM(l);
  switch (message) {
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: {
      PAINTSTRUCT p;
      HDC dc = BeginPaint(window, &p);
      Paint(window, dc);
      EndPaint(window, &p);
      return 0;
    }
    case WM_PRINTCLIENT: Paint(window, reinterpret_cast<HDC>(w)); return 0;
    case WM_MOUSEACTIVATE: {
      // The keyboard stays with Premiere. Only bring Premiere forward.
      DWORD process = 0;
      GetWindowThreadProcessId(GetForegroundWindow(), &process);
      if (process != GetCurrentProcessId()) SetForegroundWindow(GetAncestor(window, GA_ROOT));
      return MA_NOACTIVATE;
    }
    case WM_MOUSEMOVE: {
      gEditor.Move(x, y, Keys());
      TRACKMOUSEEVENT track = {sizeof track, TME_LEAVE, window, 0};
      TrackMouseEvent(&track);
      return 0;
    }
    case WM_MOUSELEAVE: gEditor.Leave(); return 0;
    case WM_LBUTTONDOWN:
    case WM_LBUTTONDBLCLK:
      if (!gEditor.Busy()) Reload();
      gEditor.Move(x, y, Keys());
      if (message == WM_LBUTTONDOWN) gEditor.Down(x, y, Keys());
      else gEditor.DoubleClick(x, y, Keys());
      if (gEditor.Busy()) SetCapture(window);
      return 0;
    case WM_MBUTTONDOWN:
      gEditor.MiddleDown(x, y);
      if (gEditor.Busy()) SetCapture(window);
      return 0;
    case WM_LBUTTONUP:
    case WM_MBUTTONUP: {
      if (!gEditor.Busy()) return 0;
      // Finish first: losing the capture means the drag was interrupted.
      const int keys = Keys();
      SetWindowLongPtrW(window, GWLP_USERDATA, 1);
      ReleaseCapture();
      SetWindowLongPtrW(window, GWLP_USERDATA, 0);
      gEditor.Up(x, y, keys);
      return 0;
    }
    case WM_CAPTURECHANGED:
      if (!GetWindowLongPtrW(window, GWLP_USERDATA) && reinterpret_cast<HWND>(l) != window) gEditor.CancelDrag();
      return 0;
    case WM_RBUTTONDOWN:
      if (gEditor.Busy()) {
        gEditor.CancelDrag();
        ReleaseCapture();
      } else {
        // The menu runs its own loop: open it outside this message.
        PostMessageW(window, kMenuMessage, 0, l);
      }
      return 0;
    case kMenuMessage: gEditor.RightClick(x, y); return 0;
    case WM_CONTEXTMENU: return 0;
    case WM_MOUSEWHEEL: {
      // With a modifier the wheel belongs to Premiere: it scrolls and zooms time.
      if (Keys()) return SendMessageW(GetParent(window), message, w, l);
      POINT at = {x, y};
      ScreenToClient(window, &at);
      gEditor.Wheel(at.x, at.y, GET_WHEEL_DELTA_WPARAM(w));
      return 0;
    }
    case WM_SETCURSOR:
      if (LOWORD(l) != HTCLIENT) break;
      SetCursor(LoadCursorW(nullptr, reinterpret_cast<LPCWSTR>(gEditor.OverField() ? IDC_SIZEWE : gEditor.OverHandle() ? IDC_HAND : IDC_ARROW)));
      return TRUE;
    case WM_NCDESTROY:
      gEditor.CancelDrag();
      gWindow = nullptr;
      break;
    default: break;
  }
  return DefWindowProcW(window, message, w, l);
}

bool Open(HWND parent) {
  static const bool ready = [] {
    Gdiplus::GdiplusStartupInput input;
    ULONG_PTR token;
    if (Gdiplus::GdiplusStartup(&token, &input, nullptr) != Gdiplus::Ok) return false;
    WNDCLASSW c = {};
    c.style = CS_DBLCLKS;
    c.lpfnWndProc = Procedure;
    c.hInstance = Self();
    c.lpszClassName = L"AlbertGraph";
    if (!RegisterClassW(&c)) return false;
    LoadSaved();
    return true;
  }();
  if (!ready) return false;
  gWindow = CreateWindowExW(WS_EX_NOACTIVATE, L"AlbertGraph", L"", WS_CHILD | WS_CLIPSIBLINGS, 0, 0, 10, 10, parent, nullptr, Self(), nullptr);
  gNextRead = 0;
  return gWindow != nullptr;
}

}  // namespace

void GraphTick(const PanelArea* area) {
  if (gModal) return;
  if (!area) {
    if (!gWindow) return;
    if (gEditor.Busy() && GetCapture() == gWindow) ReleaseCapture();
    if (IsWindowVisible(gWindow)) ShowWindow(gWindow, SW_HIDE);
    FreeRows(gRows);
    gNextRead = 0;
    return;
  }
  if (!gWindow && !Open(area->window)) return;
  if (GetParent(gWindow) != area->window) SetParent(gWindow, area->window);
  RECT now;
  GetWindowRect(gWindow, &now);
  MapWindowPoints(nullptr, area->window, reinterpret_cast<POINT*>(&now), 2);
  const int width = area->rect.right - area->rect.left, height = area->rect.bottom - area->rect.top;
  if (!EqualRect(&now, &area->rect)) SetWindowPos(gWindow, HWND_TOP, area->rect.left, area->rect.top, width, height, SWP_NOACTIVATE);
  gEditor.Resize(width, height, area->scale);
  gEditor.SetTime(area->start, area->end, area->playhead);
  // Nothing changes behind an open dialog, and reading during one is not safe.
  if (IsWindowEnabled(Top()) && GetTickCount64() >= gNextRead) Reload();
  if (!IsWindowVisible(gWindow)) ShowWindow(gWindow, SW_SHOWNA);
}

}  // namespace albert_live
