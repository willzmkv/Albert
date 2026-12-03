#pragma once

#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <sstream>
#include <string>

namespace albert {

struct BricksStreamSpec {
  bool hasVideo = true;
  bool hasAudio = false;
  std::int32_t videoFrameRate = 30000;
  std::int32_t videoFrameRateDivisor = 1001;
  std::int64_t videoFrameCount = 90;
  std::int32_t width = 1920;
  std::int32_t height = 1080;
  double audioSampleRate = 48000.0;
};

namespace detail {

inline bool ExtractBoolField(const std::string& json, const char* key, bool fallback) {
  std::string pattern = std::string("\"") + key + "\"";
  std::size_t pos = json.find(pattern);
  if (pos == std::string::npos) return fallback;
  std::size_t colon = json.find(':', pos + pattern.size());
  if (colon == std::string::npos) return fallback;
  std::size_t valPos = json.find_first_not_of(" \t\r\n", colon + 1);
  if (valPos == std::string::npos) return fallback;
  if (json.compare(valPos, 4, "true") == 0) return true;
  if (json.compare(valPos, 5, "false") == 0) return false;
  return fallback;
}

inline std::int64_t ExtractIntField(const std::string& json, const char* key, std::int64_t fallback) {
  std::string pattern = std::string("\"") + key + "\"";
  std::size_t pos = json.find(pattern);
  if (pos == std::string::npos) return fallback;
  std::size_t colon = json.find(':', pos + pattern.size());
  if (colon == std::string::npos) return fallback;
  std::size_t valPos = json.find_first_not_of(" \t\r\n", colon + 1);
  if (valPos == std::string::npos) return fallback;
  char* endPtr = nullptr;
  long long parsed = std::strtoll(json.c_str() + valPos, &endPtr, 10);
  if (endPtr == json.c_str() + valPos) return fallback;
  return static_cast<std::int64_t>(parsed);
}

} // namespace detail

inline bool ParseBricksJson(const std::string& json, BricksStreamSpec& out) {
  if (json.find("streams") == std::string::npos) {
    return false;
  }
  out.hasVideo = detail::ExtractBoolField(json, "hasVideo", true);
  out.hasAudio = detail::ExtractBoolField(json, "hasAudio", false);
  out.videoFrameRate = static_cast<std::int32_t>(detail::ExtractIntField(json, "videoFrameRate", 30000));
  out.videoFrameRateDivisor = static_cast<std::int32_t>(detail::ExtractIntField(json, "videoFrameRateDivisor", 1001));
  out.videoFrameCount = detail::ExtractIntField(json, "videoFrameCount", 90);
  out.width = static_cast<std::int32_t>(detail::ExtractIntField(json, "width", 1920));
  out.height = static_cast<std::int32_t>(detail::ExtractIntField(json, "height", 1080));

  if (out.videoFrameRate <= 0) out.videoFrameRate = 30000;
  if (out.videoFrameRateDivisor <= 0) out.videoFrameRateDivisor = 1001;
  if (out.videoFrameCount <= 0) out.videoFrameCount = 1;
  if (out.width <= 0) out.width = 1920;
  if (out.height <= 0) out.height = 1080;
  return true;
}

inline bool LoadBricksFileUtf8Path(const std::wstring& path, BricksStreamSpec& out) {
  std::ifstream ifs(path, std::ios::in | std::ios::binary);
  if (!ifs.is_open()) return false;
  std::ostringstream ss;
  ss << ifs.rdbuf();
  return ParseBricksJson(ss.str(), out);
}

} // namespace albert
