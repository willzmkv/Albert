#pragma once

#include <cstdio>
#include <sstream>
#include <string>
#include <vector>

namespace albert_cs {

struct PipeCommandRequest {
  std::string id;
  std::string op;
  std::string commandId;
  std::string contextId;
  bool hasExplicitContext = false;
};

inline std::string TrimAscii(const std::string& raw) {
  std::size_t start = 0;
  while (start < raw.size()) {
    char c = raw[start];
    if (c != ' ' && c != '\t' && c != '\r' && c != '\n') break;
    ++start;
  }
  std::size_t end = raw.size();
  while (end > start) {
    char c = raw[end - 1];
    if (c != ' ' && c != '\t' && c != '\r' && c != '\n') break;
    --end;
  }
  return raw.substr(start, end - start);
}

inline std::string JsonEscape(const std::string& input) {
  std::string out;
  out.reserve(input.size() + 8);
  for (unsigned char c : input) {
    switch (c) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\b':
        out += "\\b";
        break;
      case '\f':
        out += "\\f";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (c < 0x20) {
          char buf[7];
          snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

inline bool ExtractJsonStringField(const std::string& json, const std::string& key, std::string& outVal, bool& found) {
  found = false;
  outVal.clear();
  const std::string quotedKey = "\"" + key + "\"";
  std::size_t pos = 0;
  while (pos < json.size()) {
    pos = json.find(quotedKey, pos);
    if (pos == std::string::npos) return true;
    std::size_t cur = pos + quotedKey.size();
    while (cur < json.size() && (json[cur] == ' ' || json[cur] == '\t' || json[cur] == '\r' || json[cur] == '\n')) {
      ++cur;
    }
    if (cur >= json.size() || json[cur] != ':') {
      pos += quotedKey.size();
      continue;
    }
    ++cur;
    while (cur < json.size() && (json[cur] == ' ' || json[cur] == '\t' || json[cur] == '\r' || json[cur] == '\n')) {
      ++cur;
    }
    if (cur >= json.size() || json[cur] != '"') {
      return false;
    }
    ++cur;
    std::string decoded;
    while (cur < json.size()) {
      char ch = json[cur++];
      if (ch == '"') {
        found = true;
        outVal = decoded;
        return true;
      }
      if (ch == '\\') {
        if (cur >= json.size()) return false;
        char esc = json[cur++];
        switch (esc) {
          case '"': decoded.push_back('"'); break;
          case '\\': decoded.push_back('\\'); break;
          case '/': decoded.push_back('/'); break;
          case 'b': decoded.push_back('\b'); break;
          case 'f': decoded.push_back('\f'); break;
          case 'n': decoded.push_back('\n'); break;
          case 'r': decoded.push_back('\r'); break;
          case 't': decoded.push_back('\t'); break;
          default: decoded.push_back(esc); break;
        }
      } else {
        decoded.push_back(ch);
      }
    }
    return false;
  }
  return true;
}

inline bool ParsePipeRequestJson(const std::string& rawJson, PipeCommandRequest& outReq) {
  outReq = PipeCommandRequest{};
  std::string trimmed = TrimAscii(rawJson);
  if (trimmed.empty() || trimmed.front() != '{' || trimmed.back() != '}') {
    return false;
  }
  bool hasId = false;
  bool hasOp = false;
  bool hasCmd = false;
  bool hasCtx = false;
  if (!ExtractJsonStringField(trimmed, "id", outReq.id, hasId)) return false;
  if (!ExtractJsonStringField(trimmed, "op", outReq.op, hasOp)) return false;
  if (!ExtractJsonStringField(trimmed, "commandId", outReq.commandId, hasCmd)) return false;
  if (!ExtractJsonStringField(trimmed, "contextId", outReq.contextId, hasCtx)) return false;
  outReq.hasExplicitContext = hasCtx;
  if (!hasOp || outReq.op.empty()) {
    outReq.op = hasCmd ? "exec" : "ping";
  }
  if (outReq.op != "ping" && outReq.op != "exec") {
    return false;
  }
  if (outReq.op == "exec" && (!hasCmd || outReq.commandId.empty())) {
    return false;
  }
  return true;
}

struct DiscoveredCommand {
  std::string contextId;
  std::string contextName;
  std::string commandId;
  std::string commandName;
};

inline std::string BuildDiscoveredContextsJson(const std::vector<DiscoveredCommand>& entries) {
  std::ostringstream oss;
  oss << "[";
  for (std::size_t i = 0; i < entries.size(); ++i) {
    if (i > 0) oss << ",";
    oss << "{\"contextId\":\"" << JsonEscape(entries[i].contextId) << "\""
        << ",\"contextName\":\"" << JsonEscape(entries[i].contextName) << "\""
        << ",\"commandId\":\"" << JsonEscape(entries[i].commandId) << "\""
        << ",\"commandName\":\"" << JsonEscape(entries[i].commandName) << "\"}";
  }
  oss << "]";
  return oss.str();
}

inline std::string BuildStatusJson(
    unsigned long pid,
    bool connected,
    unsigned int hostIdentifier,
    unsigned long long updateCounter,
    unsigned int commandCount,
    const std::vector<DiscoveredCommand>& adjCommands,
    const std::string& lastError = "") {
  std::ostringstream oss;
  oss << "{\"version\":1"
      << ",\"pluginId\":\"Albert.ControlSurface\""
      << ",\"pid\":" << pid
      << ",\"connected\":" << (connected ? "true" : "false")
      << ",\"hostIdentifier\":" << hostIdentifier
      << ",\"updateCounter\":" << updateCounter
      << ",\"commandCount\":" << commandCount
      << ",\"matchedAdjustmentCommands\":" << BuildDiscoveredContextsJson(adjCommands);
  if (!lastError.empty()) {
    oss << ",\"lastError\":\"" << JsonEscape(lastError) << "\"";
  }
  oss << "}\n";
  return oss.str();
}

inline std::string BuildExecAckJson(
    bool ok,
    const std::string& id,
    const std::string& op,
    const std::string& commandId,
    const std::string& usedContextId,
    int spErr,
    unsigned long long updateCounter,
    unsigned int commandCount,
    const std::vector<DiscoveredCommand>& adjCommands,
    const std::string& errorMessage = "") {
  std::ostringstream oss;
  oss << "{\"ok\":" << (ok ? "true" : "false")
      << ",\"id\":\"" << JsonEscape(id) << "\""
      << ",\"op\":\"" << JsonEscape(op) << "\"";
  if (!commandId.empty()) {
    oss << ",\"commandId\":\"" << JsonEscape(commandId) << "\""
        << ",\"contextId\":\"" << JsonEscape(usedContextId) << "\""
        << ",\"spErr\":" << spErr;
  }
  oss << ",\"updateCounter\":" << updateCounter
      << ",\"commandCount\":" << commandCount
      << ",\"matchedAdjustmentCommands\":" << BuildDiscoveredContextsJson(adjCommands);
  if (!errorMessage.empty()) {
    oss << ",\"error\":\"" << JsonEscape(errorMessage) << "\"";
  }
  oss << "}\n";
  return oss.str();
}

} // namespace albert_cs
