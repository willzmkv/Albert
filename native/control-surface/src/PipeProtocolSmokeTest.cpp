#include "PipeProtocol.hpp"

#include <cassert>
#include <iostream>

int main() {
  using namespace albert_cs;

  PipeCommandRequest pingReq;
  assert(ParsePipeRequestJson("{\"id\":\"req-1\",\"op\":\"ping\"}\n", pingReq));
  assert(pingReq.id == "req-1");
  assert(pingReq.op == "ping");

  PipeCommandRequest execReq;
  assert(ParsePipeRequestJson(
      "  {\"id\":\"req-2\",\"op\":\"exec\",\"commandId\":\"cmd.clip.adjustmentlayer\"}  \r\n",
      execReq));
  assert(execReq.id == "req-2");
  assert(execReq.op == "exec");
  assert(execReq.commandId == "cmd.clip.adjustmentlayer");
  assert(!execReq.hasExplicitContext);

  PipeCommandRequest ctxReq;
  assert(ParsePipeRequestJson(
      "{\"id\":\"req-3\",\"op\":\"exec\",\"contextId\":\"Timeline\",\"commandId\":\"cmd.clip.adjustmentlayer\"}",
      ctxReq));
  assert(ctxReq.hasExplicitContext);
  assert(ctxReq.contextId == "Timeline");

  PipeCommandRequest badReq;
  assert(!ParsePipeRequestJson("{\"op\":\"exec\"}", badReq));
  assert(!ParsePipeRequestJson("not-json", badReq));

  std::vector<DiscoveredCommand> cmds = {
      {"Timeline", "Timeline", "cmd.clip.adjustmentlayer", "Adjustment Layer"},
  };
  std::string status = BuildStatusJson(1234, true, 1, 7, 500, cmds);
  assert(status.find("\"pluginId\":\"Albert.ControlSurface\"") != std::string::npos);
  assert(status.find("\"cmd.clip.adjustmentlayer\"") != std::string::npos);

  std::string ack = BuildExecAckJson(
      true,
      "req-2",
      "exec",
      "cmd.clip.adjustmentlayer",
      "Timeline",
      0,
      8,
      500,
      cmds);
  assert(ack.find("\"ok\":true") != std::string::npos);
  assert(ack.find("\"contextId\":\"Timeline\"") != std::string::npos);

  unsigned int mods = 0;
  unsigned int vk = 0;
  std::string canon;
  assert(ParseWin32HotkeySpec("Ctrl+Alt+Space", mods, vk, canon));
  assert(mods == (kHotkeyModControl | kHotkeyModAlt));
  assert(vk == 0x20);
  assert(canon == "Ctrl+Alt+Space");

  assert(ParseWin32HotkeySpec("ctrl + shift + p", mods, vk, canon));
  assert(mods == (kHotkeyModControl | kHotkeyModShift));
  assert(vk == 'P');
  assert(canon == "Ctrl+Shift+P");

  assert(ParseWin32HotkeySpec("F8", mods, vk, canon));
  assert(mods == 0);
  assert(vk == 0x77);
  assert(canon == "F8");

  assert(!ParseWin32HotkeySpec("Space", mods, vk, canon));
  assert(!ParseWin32HotkeySpec("K", mods, vk, canon));

  std::string outConcierge;
  std::string outCommand;
  ExtractConciergeShortcutsFromConfigJson(
      "{\"language\":\"pt-BR\",\"conciergeShortcut\":\"Ctrl+Alt+Space\",\"conciergeCommandShortcut\":\"Alt+Shift+C\"}",
      outConcierge,
      outCommand);
  assert(outConcierge == "Ctrl+Alt+Space");
  assert(outCommand == "Shift+Alt+C");

  ExtractConciergeShortcutsFromConfigJson("{}", outConcierge, outCommand);
  assert(outConcierge == "Ctrl+Alt+K");
  assert(outCommand == "Ctrl+Shift+P");

  std::string hkJson = BuildHotkeyEventJson(7, "concierge", "Ctrl+Alt+Space", 1700000000000ULL);
  assert(hkJson.find("\"seq\":7") != std::string::npos);
  assert(hkJson.find("\"mode\":\"concierge\"") != std::string::npos);
  assert(hkJson.find("\"shortcut\":\"Ctrl+Alt+Space\"") != std::string::npos);

  std::cout << "PipeProtocolSmokeTest PASSED\n";
  return 0;
}
