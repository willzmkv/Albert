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

  std::cout << "PipeProtocolSmokeTest PASSED\n";
  return 0;
}
