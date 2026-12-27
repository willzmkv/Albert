// Curve rules, the hook, and the build table. With a path to Premiere's exe,
// also checks the table against that file without running it.
#include "curve.hpp"
#include "image.hpp"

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

static void TestImage(const char* premiere) {
  char reason[96] = "";
  CHECK(!IdentifyPremiere(reinterpret_cast<uint8_t*>(GetModuleHandleW(nullptr)), reason, sizeof reason));
  CHECK(strstr(reason, "unknown Premiere build"));
  if (!premiere) return;
  // Maps the sections and runs no code. Wine leaves out the relocations.
  HMODULE image = LoadLibraryExA(premiere, nullptr, DONT_RESOLVE_DLL_REFERENCES);
  CHECK(image != nullptr);
  if (!image) return;
  auto* base = reinterpret_cast<uint8_t*>(image);
  const PremiereBuild* build = IdentifyPremiere(base, reason, sizeof reason);
  if (!build) build = IdentifyPremiere(base, reason, sizeof reason, 0x140000000);
  printf("premiere: %s\n", build ? build->version : reason);
  CHECK(build != nullptr);
}

int main(int argc, char** argv) {
  TestCurve();
  TestHook();
  TestImage(argc > 1 ? argv[1] : nullptr);
  printf(gFailures ? "%d failures\n" : "ok\n", gFailures);
  return gFailures != 0;
}
