// Curve rules, the hook, and the build table. With a path to Premiere's exe,
// also checks the table against that file without running it.
#include "curve.hpp"
#include "dragdata.hpp"
#include "ease.hpp"
#include "image.hpp"
#include "path.hpp"

#include <windows.h>
#include <cmath>
#include <stdio.h>
#include <string.h>

using namespace albert_live;

static int gFailures = 0;
#define CHECK(x) do { if (!(x)) { printf("FAIL line %d: %s\n", __LINE__, #x); ++gFailures; } } while (0)
static bool Near(double a, double b, double e = 1e-6) { return std::fabs(a - b) <= e; }

static Curve Ramp(int keys = 3) {
  Curve c;
  for (int i = 0; i < keys; ++i) {
    Key k;
    k.time = static_cast<int64_t>(i * kTicksPerSecond);
    k.value = i * 100.0;
    c.keys.push_back(k);
  }
  return c;
}

static void TestCurve() {
  CHECK(SavableVelocity(-20) != -20 && Near(SavableVelocity(-20), -20, 1e-10));
  CHECK(SavableVelocity(12.5) == 12.5 && SavableVelocity(0) == 0 && SavableVelocity(1e-12) == 0);
  const int64_t half = static_cast<int64_t>(kTicksPerSecond / 2), quarter = half / 2;
  Curve c = Ramp();
  CHECK(Near(Evaluate(c, half), 50));

  // Converting to bezier alone must not move anything.
  CHECK(MakeBezier(c, 1, true, true));
  CHECK(Near(Evaluate(c, quarter), 25) && Near(SpeedAt(c, quarter), 100, 1e-3));
  CHECK(Near(c.keys[0].velocity[kOut], 100) && Near(c.keys[0].influence[kOut], kLinearInfluence));

  c = Ramp(2);
  CHECK(EasyEase(c, 0, true, true) && EasyEase(c, 1, true, true));
  CHECK(Near(Evaluate(c, half), 50));
  CHECK(Evaluate(c, quarter) < 25 && Near(SpeedAt(c, 0), 0, 1e-2));

  c = Ramp();
  CHECK(SetHandle(c, 1, kIn, 0.8, 0) && Near(c.keys[1].influence[kIn], 0.8));
  CHECK(Near(c.keys[1].influence[kOut], kLinearInfluence) && Near(c.keys[1].velocity[kOut], 100));
  CHECK(SetHandle(c, 1, kOut, 5, 40) && c.keys[1].influence[kOut] == 1);
  CHECK(!SetHandle(c, 1, kOut, NAN, 0) && !SetHandle(c, 9, kOut, 0.5, 0));
  CHECK(JoinHandles(c, 1) && Near(c.keys[1].velocity[kIn], 20) && Near(c.keys[1].velocity[kOut], 20));
  CHECK(!JoinHandles(c, 0) && !JoinHandles(c, 2));

  c = Ramp();
  CHECK(MakeHold(c, 0) && Near(Evaluate(c, half), 0) && !MakeBezier(c, 0, true, false));
  {
    // Read from Premiere 27.0: easing out of 50 into a hold keyframe at 150.
    Curve h;
    h.keys.resize(2);
    h.keys[0].value = 50;
    h.keys[1].value = 150;
    h.keys[1].time = 2 * kTicksPerSecond;
    EasyEase(h, 0, false, true);
    MakeHold(h, 1);
    CHECK(Near(Evaluate(h, kTicksPerSecond / 2), 61.779, 1e-3) && Near(Evaluate(h, kTicksPerSecond), 85.637, 1e-3));
  }
  CHECK(MakeLinear(c, 0) && Near(Evaluate(c, half), 50));

  c.point = true;
  CHECK(SetHandle(c, 1, kIn, 0.5, -30) && c.keys[1].velocity[kIn] == 0);
  CHECK(SetHandle(c, 1, kIn, 0.5, 900) && Near(c.keys[1].velocity[kIn], 200));

  Key a, b;
  b.x = 3; b.y = 4;
  CHECK(Near(PathLength(a, b), 5));
  // Quarter circle of radius 1, whose cubic approximation is within 0.03 %.
  a.x = 1; a.y = 0; b.x = 0; b.y = 1;
  a.spatialMode = b.spatialMode = kBezier;
  a.tangent[3] = 0.5522847498; b.tangent[0] = 0.5522847498;
  CHECK(Near(PathLength(a, b), 1.5707963, 5e-4));
}

static bool SameShape(const Curve& a, const Curve& b, double tolerance) {
  const int64_t from = a.keys.front().time, to = a.keys.back().time;
  for (int i = 0; i <= 200; ++i) {
    const int64_t t = from + (to - from) / 200 * i;
    if (!Near(Evaluate(a, t), Evaluate(b, t), tolerance)) {
      printf("  differs at %d/200: %g %g\n", i, Evaluate(a, t), Evaluate(b, t));
      return false;
    }
  }
  return true;
}

static Curve TwoKeys(double from, double to, double seconds) {
  Curve c;
  c.keys.resize(2);
  c.keys[0].value = from;
  c.keys[1].value = to;
  c.keys[1].time = static_cast<int64_t>(seconds * kTicksPerSecond);
  return c;
}

static void TestSplit() {
  Curve c = TwoKeys(10, 60, 2);
  SetHandle(c, 0, kOut, 0.7, -20);
  SetHandle(c, 1, kIn, 0.45, -35);
  Curve cut = c;
  const int at = SplitAt(cut, static_cast<int64_t>(0.6 * kTicksPerSecond), kPoint);
  CHECK(at == 1 && cut.keys.size() == 3 && cut.keys[1].kind == kPoint);
  CHECK(SameShape(c, cut, 1e-4));
  Curve line = TwoKeys(0, 8, 1), halved = line;
  CHECK(SplitAt(halved, line.keys[1].time / 4, kPoint) == 1);
  CHECK(SameShape(line, halved, 1e-6));

  Curve turned = c;
  CHECK(SplitTurns(turned, 0) && turned.keys.size() == 4);
  CHECK(SameShape(c, turned, 1e-4));
  double low, high;
  Reach(c, 0, low, high);
  CHECK(low < 10 && high > 60 && Near(turned.keys[1].value, low) && Near(turned.keys[2].value, high));
  Curve back = turned;
  CHECK(JoinTurns(back, 0, 3) && back.keys.size() == 2);
  CHECK(Near(back.keys[0].influence[kOut], 0.7, 1e-3) && Near(back.keys[1].influence[kIn], 0.45, 1e-3));

  Key k;
  k.kind = kPeak;
  MarkKind(k);
  CHECK(KindOf(k) == kPeak && Near(k.influence[0], kLinearInfluence, 1e-10));
  CHECK(KindOf(Key()) == kUserKey);
}

static void TestEases() {
  CHECK(StandardEases().size() == 15);
  for (const Ease& e : StandardEases()) {
    CHECK(ValidEaseShape(e));
    const Curve shape = EasePreview(e);
    CHECK(shape.keys.size() == e.nodes.size());
    Curve c = TwoKeys(100, 40, 3);
    int right = 1;
    CHECK(!ApplyEase(c, 0, right, e) && right == static_cast<int>(e.nodes.size()) - 1);
    for (int i = 0; i <= 50; ++i) {
      const double want = 100 - 60 * Evaluate(shape, shape.keys.back().time / 50 * i);
      CHECK(Near(Evaluate(c, c.keys.back().time / 50 * i), want, 1e-3));
    }
    Ease again;
    CHECK(CaptureEase(c, 0, right, again));
    int same = right;
    Curve twice = c;
    CHECK(!ApplyEase(twice, 0, same, again) && same == right && SameShape(c, twice, 1e-6));
  }
  Curve flat = TwoKeys(5, 5, 1);
  int right = 1;
  CHECK(ApplyEase(flat, 0, right, StandardEases()[0]) != nullptr);

  std::vector<Ease> mine(StandardEases().begin() + 9, StandardEases().begin() + 13), read;
  mine[0].name = L"Minha \"curva\" \\ ação";
  CHECK(ReadPresets(WritePresets(mine), read) && read.size() == 4);
  CHECK(read[0].name == mine[0].name && Near(read[0].nodes[1].velocity[kIn], -1.9));
  CHECK(read[3].nodes.size() == mine[3].nodes.size());
  CHECK(!ReadPresets("{\"version\":1}", read) && !ReadPresets("{\"presets\":[{", read) && !ReadPresets("", read));
}

static void TestPath() {
  Curve c = TwoKeys(0, 0, 2);
  c.point = true;
  c.keys[0].x = 0.25; c.keys[0].y = 0.25;
  c.keys[1].x = 0.75; c.keys[1].y = 0.5;
  const FrameSize hd = {1920, 1080};
  Curve graph = PathToGraph(c, hd);
  CHECK(Near(graph.keys[1].value, std::hypot(960, 270), 1e-6));
  for (const Ease& e : StandardEases()) {
    Curve g = graph;
    int right = 1;
    CHECK(!ApplyEase(g, 0, right, e));
    Curve native;
    CHECK(!GraphToPath(g, native));
    for (const Key& k : native.keys) CHECK(k.velocity[0] >= 0 && k.velocity[1] >= 0);
    for (Key& k : native.keys) {  // As Premiere gives them back.
      MarkKind(k);
      k.kind = KindOf(k);
    }
    const Curve shown = PathToGraph(native, hd);
    CHECK(shown.keys.size() == g.keys.size());
    CHECK(SameShape(g, shown, 1.0));
  }
  CHECK(PathIsStraight(c));
  Key third = c.keys[1];
  third.time *= 2;
  third.x = 0.5; third.y = 0.9;
  c.keys.push_back(third);
  CHECK(RoundPath(c) && !PathIsStraight(c));
  Curve g = PathToGraph(c, hd), native;
  CHECK(!GraphToPath(g, native));
  CHECK(Near(native.keys[2].value, PathLength(c.keys[0], c.keys[1]) + PathLength(c.keys[1], c.keys[2]), 1e-9));
  SetHandle(g, 0, kOut, 0.5, -300);
  CHECK(GraphToPath(g, native) != nullptr);
  StraightenPath(c);
  CHECK(PathIsStraight(c));
}

__attribute__((noinline, aligned(16))) static int Victim(volatile int* p) {
  int total = 0;
  for (int i = 0; i < 4; ++i) total += p[i] * 3 + (p[(i + 1) % 4] ^ 5);
  return total;
}
static void* volatile gOriginal = nullptr;
static int Detour(volatile int* p) { return reinterpret_cast<int (*)(volatile int*)>(gOriginal)(p) + 1000; }

// Starts like Premiere's functions do: one 5-byte store into the caller's frame.
__attribute__((naked, noinline, aligned(16))) static int Framed(volatile int*) {
  __asm__("movq %rcx, 8(%rsp)\n pushq %rbx\n subq $32, %rsp\n call *gVictimPlain(%rip)\n addq $32, %rsp\n popq %rbx\n ret");
}
extern "C" { __attribute__((used)) int (*gVictimPlain)(volatile int*) = Victim; }

static DWORD WINAPI Spin(void* stop) {
  volatile int data[4] = {1, 2, 3, 4};
  while (!*static_cast<volatile LONG*>(stop)) {
    const int r = Framed(data);
    if (r != Victim(data) && r != Victim(data) + 1000) ++gFailures;
  }
  return 0;
}

static void TestHook() {
  volatile LONG stop = 0;
  HANDLE threads[4];
  for (HANDLE& t : threads) t = CreateThread(nullptr, 0, Spin, const_cast<LONG*>(&stop), 0, nullptr);
  Sleep(20);
  volatile int data[4] = {1, 2, 3, 4};
  const int plain = Framed(data);
  CHECK(InstallHook(reinterpret_cast<uint8_t*>(&Framed), reinterpret_cast<void*>(&Detour), 5, &gOriginal));
  CHECK(Framed(data) == plain + 1000);
  CHECK(!InstallHook(reinterpret_cast<uint8_t*>(&Framed), reinterpret_cast<void*>(&Detour), 4, &gOriginal));
  Sleep(50);
  stop = 1;
  WaitForMultipleObjects(4, threads, TRUE, 5000);
}

// Chromium's layout: payload size, number of pairs, then type and text of each.
static std::vector<uint8_t> WebData(const std::vector<std::wstring>& texts) {
  std::vector<uint8_t> out(8);
  for (const std::wstring& text : texts) {
    const uint32_t count = static_cast<uint32_t>(text.size());
    const size_t at = out.size();
    out.resize(at + 4 + ((count * 2 + 3) & ~3u));
    memcpy(&out[at], &count, 4);
    memcpy(&out[at + 4], text.data(), count * 2);
  }
  const uint32_t payload = static_cast<uint32_t>(out.size() - 4), pairs = static_cast<uint32_t>(texts.size() / 2);
  memcpy(&out[0], &payload, 4);
  memcpy(&out[4], &pairs, 4);
  return out;
}

static AssetDrag Dragged(const std::wstring& text, const std::wstring& definition = L"{}") {
  const std::vector<uint8_t> data = WebData({L"com.adobe.cep.dnd.file.0", L"C:\\x.mp4", kAssetDragType, text, kDefinitionDragType, definition});
  return ParseAssetDrag(data.data(), data.size());
}

static void TestDrag() {
  AssetDrag d = Dragged(L"media\nD:\\\u00c1udio\\a b.wav\nC:/clips/b.mp4");
  CHECK(d.kind == DragKind::kMedia && d.paths.size() == 2);
  CHECK(d.paths.size() == 2 && d.paths[0] == L"D:\\\u00c1udio\\a b.wav" && d.paths[1] == L"C:\\clips\\b.mp4");
  CHECK(Dragged(L"template\nC:\\t.mogrt").kind == DragKind::kTemplate && Dragged(L"template\nC:\\t.mogrt").definition == L"{}");
  CHECK(Dragged(L"template\nC:\\t.mogrt", L"").kind == DragKind::kNone);
  CHECK(!d.videoOnly && Dragged(L"media-silent\nC:\\a.mp4").videoOnly && Dragged(L"media-silent\nC:\\a.mp4").kind == DragKind::kMedia);
  for (const wchar_t* bad : {L"", L"media", L"media\n", L"media\nclip.mp4", L"other\nC:\\a.mp4", L"template\nC:\\a.mogrt\nC:\\b.mogrt",
                             L"media\nC:\\a.mp4\nb.mp4", L"media\nC:\\a\tb.mp4"}) {
    CHECK(Dragged(bad).kind == DragKind::kNone && Dragged(bad).paths.empty());
  }
  const std::vector<uint8_t> other = WebData({L"com.adobe.cep.dnd.file.0", L"C:\\x.mp4"});
  CHECK(ParseAssetDrag(other.data(), other.size()).kind == DragKind::kNone);
  // Cut short or with false sizes, it must be refused without reading past the end.
  const std::vector<uint8_t> whole = WebData({kAssetDragType, L"media\nC:\\clip.mp4"});
  for (size_t size = 0; size < whole.size() - 2; ++size) {
    const std::vector<uint8_t> part(whole.begin(), whole.begin() + size);
    CHECK(ParseAssetDrag(part.data(), part.size()).kind == DragKind::kNone);
  }
  for (const size_t at : {size_t{0}, size_t{4}, size_t{8}}) {
    std::vector<uint8_t> bad = whole;
    memset(&bad[at], 0xff, 4);
    CHECK(ParseAssetDrag(bad.data(), bad.size()).kind == DragKind::kNone);
  }
  CHECK(AssetListJson({L"C:\\a.mp4"}) == L"[{\"InPoint\":0,\"OutPoint\":0,\"Path\":\"C:\\\\a.mp4\"}]");
  CHECK(LongPath(L"C:\\a") == L"\\\\?\\C:\\a" && LongPath(L"\\\\nas\\a") == L"\\\\?\\UNC\\nas\\a");

  const HostStrings<wchar_t> list({L"ab", L"a much longer text than the inside size"});
  auto* const* view = static_cast<const uint64_t* const*>(list.Get());
  CHECK(view[1] - view[0] == 8 && view[2] == view[1]);
  CHECK(view[0][2] == 2 && view[0][3] >= 8 && wcscmp(reinterpret_cast<const wchar_t*>(view[0][0]), L"ab") == 0);
  CHECK(view[0][6] == 39 && view[0][7] >= 39);
}

static void TestImage(const char* premiere) {
  char reason[96] = "";
  CHECK(!IdentifyPremiere(reinterpret_cast<uint8_t*>(GetModuleHandleW(nullptr)), reason, sizeof reason));
  CHECK(strstr(reason, "unknown Premiere build"));
  if (!premiere) return;
  // Maps the sections and runs no code. Under Wine the pointers inside may be
  // relative to another address than the one it got, so one known entry tells
  // which, and the whole table has to agree with it.
  HMODULE image = LoadLibraryExA(premiere, nullptr, DONT_RESOLVE_DLL_REFERENCES);
  CHECK(image != nullptr);
  if (!image) return;
  auto* base = reinterpret_cast<uint8_t*>(image);
  const PremiereBuild* build = nullptr;
  for (int i = 0; i < kBuildCount && !build; ++i) {
    const SlotEntry& known = kBuilds[i].slots[0];
    const auto* nt = reinterpret_cast<IMAGE_NT_HEADERS64*>(base + reinterpret_cast<IMAGE_DOS_HEADER*>(base)->e_lfanew);
    if (nt->FileHeader.TimeDateStamp != kBuilds[i].timestamp) continue;
    build = IdentifyPremiere(base, reason, sizeof reason, *reinterpret_cast<uint64_t*>(base + known.rva) - known.target);
  }
  printf("premiere: %s\n", build ? build->version : reason);
  CHECK(build != nullptr);
}

int main(int argc, char** argv) {
  TestCurve();
  TestSplit();
  TestEases();
  TestPath();
  TestHook();
  TestDrag();
  TestImage(argc > 1 ? argv[1] : nullptr);
  printf(gFailures ? "%d failures\n" : "ok\n", gFailures);
  return gFailures != 0;
}
