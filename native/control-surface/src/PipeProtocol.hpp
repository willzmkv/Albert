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
    const std::string& lastError = "",
    const std::string& nativeStatus = "") {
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
  if (!nativeStatus.empty()) {
    oss << ",\"native\":\"" << JsonEscape(nativeStatus) << "\"";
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
    const std::string& errorMessage = "",
    const std::string& nativeStatus = "",
    const std::string& nativeError = "") {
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
  if (!nativeStatus.empty()) {
    oss << ",\"native\":\"" << JsonEscape(nativeStatus) << "\"";
  }
  if (!nativeError.empty()) {
    oss << ",\"nativeError\":\"" << JsonEscape(nativeError) << "\"";
  }
  oss << "}\n";
  return oss.str();
}

constexpr unsigned int kHotkeyModAlt = 0x0001;
constexpr unsigned int kHotkeyModControl = 0x0002;
constexpr unsigned int kHotkeyModShift = 0x0004;
constexpr unsigned int kHotkeyModNoRepeat = 0x4000;

inline std::string ToLowerAscii(const std::string& raw) {
  std::string out;
  out.reserve(raw.size());
  for (unsigned char c : raw) {
    if (c >= 'A' && c <= 'Z') {
      out.push_back(static_cast<char>(c - 'A' + 'a'));
    } else {
      out.push_back(static_cast<char>(c));
    }
  }
  return out;
}

inline bool ParseWin32HotkeySpec(
    const std::string& raw,
    unsigned int& outModifiers,
    unsigned int& outVk,
    std::string& outCanonical) {
  outModifiers = 0;
  outVk = 0;
  outCanonical.clear();

  const std::string clean = TrimAscii(raw);
  if (clean.empty()) return false;

  bool ctrl = false;
  bool shift = false;
  bool alt = false;
  std::string mainKeyRaw;

  std::size_t pos = 0;
  while (pos <= clean.size()) {
    std::size_t plusPos = clean.find('+', pos);
    std::string token = TrimAscii(
        plusPos == std::string::npos ? clean.substr(pos) : clean.substr(pos, plusPos - pos));
    if (!token.empty()) {
      std::string low = ToLowerAscii(token);
      if (low == "ctrl" || low == "control" || low == "cmd" || low == "meta") {
        ctrl = true;
      } else if (low == "shift") {
        shift = true;
      } else if (low == "alt" || low == "option") {
        alt = true;
      } else {
        if (!mainKeyRaw.empty()) return false;
        mainKeyRaw = token;
      }
    }
    if (plusPos == std::string::npos) break;
    pos = plusPos + 1;
  }

  if (mainKeyRaw.empty()) return false;

  const std::string lowKey = ToLowerAscii(mainKeyRaw);
  std::string canonKey;
  unsigned int vk = 0;
  bool isFnKey = false;

  if (lowKey == "space" || lowKey == "spacebar") {
    vk = 0x20;
    canonKey = "Space";
  } else if (lowKey == "esc" || lowKey == "escape") {
    vk = 0x1B;
    canonKey = "Escape";
  } else if (lowKey == "tab") {
    vk = 0x09;
    canonKey = "Tab";
  } else if (lowKey == "enter" || lowKey == "return") {
    vk = 0x0D;
    canonKey = "Enter";
  } else if (lowKey == "backspace") {
    vk = 0x08;
    canonKey = "Backspace";
  } else if (lowKey == "delete" || lowKey == "del") {
    vk = 0x2E;
    canonKey = "Delete";
  } else if (lowKey == "arrowup" || lowKey == "up") {
    vk = 0x26;
    canonKey = "ArrowUp";
  } else if (lowKey == "arrowdown" || lowKey == "down") {
    vk = 0x28;
    canonKey = "ArrowDown";
  } else if (lowKey == "arrowleft" || lowKey == "left") {
    vk = 0x25;
    canonKey = "ArrowLeft";
  } else if (lowKey == "arrowright" || lowKey == "right") {
    vk = 0x27;
    canonKey = "ArrowRight";
  } else if (lowKey.size() >= 2 && lowKey[0] == 'f') {
    int fnNum = 0;
    bool allDigits = true;
    for (std::size_t i = 1; i < lowKey.size(); ++i) {
      if (lowKey[i] < '0' || lowKey[i] > '9') {
        allDigits = false;
        break;
      }
      fnNum = fnNum * 10 + (lowKey[i] - '0');
    }
    if (allDigits && fnNum >= 1 && fnNum <= 12) {
      vk = static_cast<unsigned int>(0x70 + fnNum - 1);
      canonKey = "F" + std::to_string(fnNum);
      isFnKey = true;
    }
  } else if (lowKey.size() == 4 && lowKey.rfind("num", 0) == 0 && lowKey[3] >= '0' && lowKey[3] <= '9') {
    vk = static_cast<unsigned int>(0x60 + (lowKey[3] - '0'));
    canonKey = std::string("Num") + lowKey[3];
  } else if (mainKeyRaw.size() == 1) {
    char c = mainKeyRaw[0];
    if (c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A');
    if (c >= 'A' && c <= 'Z') {
      vk = static_cast<unsigned int>(c);
      canonKey.assign(1, c);
    } else if (c >= '0' && c <= '9') {
      vk = static_cast<unsigned int>(c);
      canonKey.assign(1, c);
    } else {
      switch (c) {
        case ';': vk = 0xBA; break;
        case '=': vk = 0xBB; break;
        case ',': vk = 0xBC; break;
        case '-': vk = 0xBD; break;
        case '.': vk = 0xBE; break;
        case '/': vk = 0xBF; break;
        case '`': vk = 0xC0; break;
        case '[': vk = 0xDB; break;
        case '\\': vk = 0xDC; break;
        case ']': vk = 0xDD; break;
        case '\'': vk = 0xDE; break;
        default: break;
      }
      if (vk != 0) canonKey.assign(1, c);
    }
  }

  if (vk == 0 || canonKey.empty()) return false;
  if (!ctrl && !alt && !isFnKey) return false;

  unsigned int mods = 0;
  if (ctrl) mods |= kHotkeyModControl;
  if (shift) mods |= kHotkeyModShift;
  if (alt) mods |= kHotkeyModAlt;

  std::string canon;
  if (ctrl) canon += "Ctrl+";
  if (shift) canon += "Shift+";
  if (alt) canon += "Alt+";
  canon += canonKey;

  outModifiers = mods;
  outVk = vk;
  outCanonical = canon;
  return true;
}

inline void ExtractConciergeShortcutsFromConfigJson(
    const std::string& json,
    std::string& outConcierge,
    std::string& outCommand) {
  outConcierge = "Ctrl+Alt+K";
  outCommand = "Ctrl+Shift+P";

  std::string val;
  bool found = false;
  if (ExtractJsonStringField(json, "conciergeShortcut", val, found) && found) {
    unsigned int m = 0, vk = 0;
    std::string canon;
    if (ParseWin32HotkeySpec(val, m, vk, canon)) {
      outConcierge = canon;
    }
  }

  val.clear();
  found = false;
  if (ExtractJsonStringField(json, "conciergeCommandShortcut", val, found) && found) {
    unsigned int m = 0, vk = 0;
    std::string canon;
    if (ParseWin32HotkeySpec(val, m, vk, canon)) {
      outCommand = canon;
    }
  }
}

inline std::string BuildHotkeyEventJson(
    unsigned long long seq,
    const std::string& mode,
    const std::string& shortcut,
    unsigned long long timestampMs) {
  std::ostringstream oss;
  oss << "{\"version\":1"
      << ",\"seq\":" << seq
      << ",\"mode\":\"" << JsonEscape(mode) << "\""
      << ",\"shortcut\":\"" << JsonEscape(shortcut) << "\""
      << ",\"timestampMs\":" << timestampMs
      << "}\n";
  return oss.str();
}

} // namespace albert_cs
