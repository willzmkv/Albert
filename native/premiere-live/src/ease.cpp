#include "ease.hpp"

#include <algorithm>
#include <cmath>
#include <stdio.h>
#include <stdlib.h>

namespace albert_live {

static Ease Simple(const wchar_t* name, double outInfluence, double outVelocity, double inInfluence, double inVelocity) {
  Ease e;
  e.name = name;
  e.nodes.resize(2);
  e.nodes[0].influence[kOut] = outInfluence;
  e.nodes[0].velocity[kOut] = outVelocity;
  e.nodes[1].time = e.nodes[1].value = 1;
  e.nodes[1].influence[kIn] = inInfluence;
  e.nodes[1].velocity[kIn] = inVelocity;
  return e;
}

// Plays an ease backwards.
static void Reverse(Ease& e) {
  std::reverse(e.nodes.begin(), e.nodes.end());
  for (EaseNode& n : e.nodes) {
    n.time = 1 - n.time;
    n.value = 1 - n.value;
    std::swap(n.velocity[kIn], n.velocity[kOut]);
    std::swap(n.influence[kIn], n.influence[kOut]);
  }
}

// A ball that falls on 1 and rebounds three times.
static Ease Bounce(const wchar_t* name, bool atStart) {
  // Contact times of the usual 11/4 bounce, with the height of each rebound.
  static const double contact[] = {0, 1 / 2.75, 2 / 2.75, 2.5 / 2.75, 1};
  static const double floorOf[] = {0, 0.75, 0.9375, 0.984375};
  Ease e;
  e.name = name;
  EaseNode first;
  first.influence[kOut] = 1.0 / 3;
  e.nodes.push_back(first);
  for (int i = 0; i < 4; ++i) {
    const double from = contact[i], to = contact[i + 1];
    const double half = i == 0 ? to - from : (to - from) / 2;
    const double speed = 2 * (1 - floorOf[i]) / half;  // Where it touches.
    if (i > 0) {
      e.nodes.back().velocity[kOut] = -speed;
      EaseNode top;
      top.time = from + half;
      top.value = floorOf[i];
      e.nodes.push_back(top);
    }
    EaseNode touch;
    touch.time = to;
    touch.value = 1;
    touch.velocity[kIn] = speed;
    e.nodes.push_back(touch);
  }
  if (atStart) Reverse(e);
  return e;
}

// A spring that settles on 1. Nodes sit on the peaks, where the speed is zero.
static Ease Elastic(const wchar_t* name, bool atStart) {
  static const double peaks[][2] = {{0.16, 1.30}, {0.34, 0.90}, {0.52, 1.035}, {0.70, 0.988}, {1, 1}};
  Ease e;
  e.name = name;
  EaseNode first;
  first.velocity[kOut] = 9;
  e.nodes.push_back(first);
  for (const auto& p : peaks) {
    EaseNode n;
    n.time = p[0];
    n.value = p[1];
    n.influence[kIn] = n.influence[kOut] = 0.37;
    e.nodes.push_back(n);
  }
  if (atStart) Reverse(e);
  return e;
}

const std::vector<Ease>& StandardEases() {
  static const std::vector<Ease> eases = {
      Simple(L"Easy ease", 1.0 / 3, 0, 1.0 / 3, 0),
      Simple(L"Medium", 0.5, 0, 0.5, 0),
      Simple(L"Strong", 0.7, 0, 0.7, 0),
      Simple(L"Extreme", 0.9, 0, 0.9, 0),
      Simple(L"Slow start", 0.5, 0, 0.1, 1.5),
      Simple(L"Very slow start", 0.85, 0, 0.1, 3),
      Simple(L"Slow end", 0.1, 1.5, 0.5, 0),
      Simple(L"Very slow end", 0.1, 3, 0.85, 0),
      Simple(L"Anticipate", 0.4, -1.9, 0.4, 0),
      Simple(L"Overshoot", 0.4, 0, 0.4, -1.9),
      Simple(L"Anticipate and overshoot", 0.4, -1.9, 0.4, -1.9),
      Bounce(L"Bounce in", true),
      Bounce(L"Bounce out", false),
      Elastic(L"Elastic in", true),
      Elastic(L"Elastic out", false),
  };
  return eases;
}

bool ValidEaseShape(const Ease& e) {
  if (e.nodes.size() < 2 || e.nodes.size() > 64) return false;
  if (e.nodes.front().time != 0 || e.nodes.front().value != 0 || e.nodes.back().time != 1 || e.nodes.back().value != 1) return false;
  double last = -1;
  for (const EaseNode& n : e.nodes) {
    if (!(n.time > last) || !(std::fabs(n.value) < 1e6)) return false;
    last = n.time;
    for (int side = kIn; side <= kOut; ++side) {
      if (!(n.influence[side] > 0 && n.influence[side] <= 1) || !(std::fabs(n.velocity[side]) < 1e6)) return false;
    }
  }
  return true;
}

bool CaptureEase(const Curve& c, int left, int right, Ease& out) {
  if (left < 0 || right <= left || right >= static_cast<int>(c.keys.size())) return false;
  const Key &a = c.keys[left], &b = c.keys[right];
  const double dt = static_cast<double>(b.time - a.time), dv = b.value - a.value;
  if (dt <= 0 || dv == 0) return false;
  const double speed = dt / kTicksPerSecond / dv;
  out.nodes.clear();
  for (int i = left; i <= right; ++i) {
    if (i < right && c.keys[i].mode == kHold) return false;
    EaseNode n;
    n.time = i == right ? 1 : static_cast<double>(c.keys[i].time - a.time) / dt;
    n.value = i == right ? 1 : (c.keys[i].value - a.value) / dv;
    for (int side = kIn; side <= kOut; ++side) {
      if ((i == left && side == kIn) || (i == right && side == kOut)) continue;
      ReadHandle(c, i, static_cast<Side>(side), n.influence[side], n.velocity[side]);
      n.influence[side] = std::clamp(n.influence[side], kMinInfluence, 1.0);
      n.velocity[side] *= speed;
    }
    out.nodes.push_back(n);
  }
  return ValidEaseShape(out);
}

const wchar_t* ApplyEase(Curve& c, int left, int& right, const Ease& e) {
  if (left < 0 || right <= left || right >= static_cast<int>(c.keys.size()) || !ValidEaseShape(e)) return L"Pick a keyframe first.";
  const double dv = c.keys[right].value - c.keys[left].value;
  const int64_t start = c.keys[left].time, ticks = c.keys[right].time - start;
  if (dv == 0) return L"Both keyframes have the same value: nothing to ease.";
  if (c.keys[right].mode == kHold) return L"The next keyframe is on hold and cannot ease in.";
  if (static_cast<double>(ticks) / kTicksPerSecond < 0.001 * static_cast<double>(e.nodes.size())) return L"Not enough time between these keyframes.";
  RemoveKeys(c, left + 1, right);
  right = left + 1;
  if (c.keys[left].mode == kHold) c.keys[left].mode = kLinear;
  if (!MakeBezier(c, left, false, true) || !MakeBezier(c, right, true, false)) return L"A keyframe on hold cannot ease in.";
  const double speed = dv / Seconds(ticks);
  const int last = static_cast<int>(e.nodes.size()) - 1;
  c.keys[left].influence[kOut] = e.nodes[0].influence[kOut];
  c.keys[left].velocity[kOut] = e.nodes[0].velocity[kOut] * speed;
  c.keys[right].influence[kIn] = e.nodes[last].influence[kIn];
  c.keys[right].velocity[kIn] = e.nodes[last].velocity[kIn] * speed;
  const double from = c.keys[left].value;
  for (int i = 1; i < last; ++i) {
    const EaseNode& n = e.nodes[i];
    Key k;
    k.time = start + llround(static_cast<double>(ticks) * n.time);
    k.value = from + dv * n.value;
    k.mode = kBezier;
    k.kind = kPoint;
    for (int side = kIn; side <= kOut; ++side) {
      k.influence[side] = n.influence[side];
      k.velocity[side] = n.velocity[side] * speed;
    }
    c.keys.insert(c.keys.begin() + right, k);
    ++right;
  }
  return nullptr;
}

Curve EasePreview(const Ease& e) {
  Curve c;
  c.keys.resize(2);
  c.keys[1].time = static_cast<int64_t>(kTicksPerSecond);
  c.keys[1].value = 1;
  int right = 1;
  ApplyEase(c, 0, right, e);
  return c;
}

static std::string Utf8(const std::wstring& text) {
  std::string out;
  for (size_t i = 0; i < text.size(); ++i) {
    uint32_t c = text[i];
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.size()) c = 0x10000 + ((c - 0xd800) << 10) + (text[++i] - 0xdc00);
    if (c < 0x80) out += static_cast<char>(c);
    else if (c < 0x800) out += static_cast<char>(0xc0 | c >> 6), out += static_cast<char>(0x80 | (c & 63));
    else if (c < 0x10000) out += static_cast<char>(0xe0 | c >> 12), out += static_cast<char>(0x80 | (c >> 6 & 63)), out += static_cast<char>(0x80 | (c & 63));
    else out += static_cast<char>(0xf0 | c >> 18), out += static_cast<char>(0x80 | (c >> 12 & 63)), out += static_cast<char>(0x80 | (c >> 6 & 63)), out += static_cast<char>(0x80 | (c & 63));
  }
  return out;
}

static void Append(std::wstring& out, uint32_t c) {
  if (c >= 0x10000) {
    out += static_cast<wchar_t>(0xd800 + ((c - 0x10000) >> 10));
    c = 0xdc00 + ((c - 0x10000) & 0x3ff);
  }
  out += static_cast<wchar_t>(c);
}

// printf follows the user's locale, where the decimal separator may be a comma.
static std::string Number(double v) {
  char text[40];
  snprintf(text, sizeof text, "%.12g", v);
  for (char* p = text; *p; ++p) {
    if (*p == ',') *p = '.';
  }
  return text;
}

std::string WritePresets(const std::vector<Ease>& presets) {
  std::string out = "{\"version\":1,\"presets\":[";
  for (size_t i = 0; i < presets.size(); ++i) {
    out += i ? ",\n{\"name\":\"" : "\n{\"name\":\"";
    for (const char c : Utf8(presets[i].name)) {
      if (c == '"' || c == '\\') out += '\\';
      if (static_cast<unsigned char>(c) >= 0x20) out += c;
    }
    out += "\",\"nodes\":[";
    for (size_t n = 0; n < presets[i].nodes.size(); ++n) {
      const EaseNode& e = presets[i].nodes[n];
      if (n) out += ',';
      out += '[' + Number(e.time) + ',' + Number(e.value) + ',' + Number(e.influence[0]) + ',' + Number(e.velocity[0]) + ',' +
             Number(e.influence[1]) + ',' + Number(e.velocity[1]) + ']';
    }
    out += "]}";
  }
  return out + "\n]}\n";
}

namespace {

// Just enough JSON for the preset file. Unknown members are skipped.
struct Reader {
  const char* p;
  const char* end;
  bool ok = true;

  void Space() { while (p < end && (*p == ' ' || *p == '\n' || *p == '\r' || *p == '\t')) ++p; }
  bool Take(char c) {
    Space();
    if (p < end && *p == c) return ++p, true;
    return false;
  }
  void Need(char c) { if (!Take(c)) ok = false; }

  std::wstring Text() {
    std::wstring out;
    Need('"');
    while (ok && p < end && *p != '"') {
      unsigned char c = static_cast<unsigned char>(*p++);
      if (c == '\\' && p < end) {
        const char e = *p++;
        if (e == 'u' && end - p >= 4) {
          uint32_t v = 0;
          for (int i = 0; i < 4; ++i) {
            const char h = *p++;
            v = v * 16 + (h >= '0' && h <= '9' ? h - '0' : (h | 32) >= 'a' && (h | 32) <= 'f' ? (h | 32) - 'a' + 10 : 0);
          }
          out += static_cast<wchar_t>(v);
        } else {
          out += e == 'n' || e == 't' || e == 'r' ? L' ' : static_cast<wchar_t>(e);
        }
      } else if (c < 0x80) {
        out += static_cast<wchar_t>(c);
      } else {
        const int more = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : 1;
        uint32_t v = c & (0x3f >> more);
        for (int i = 0; i < more && p < end; ++i) v = v << 6 | (*p++ & 63);
        Append(out, v);
      }
    }
    Need('"');
    return out;
  }

  double Real() {
    Space();
    double value = 0, sign = 1;
    bool any = false;
    if (p < end && *p == '-') sign = -1, ++p;
    while (p < end && *p >= '0' && *p <= '9') value = value * 10 + (*p++ - '0'), any = true;
    if (p < end && *p == '.') {
      double unit = 1;
      for (++p; p < end && *p >= '0' && *p <= '9'; ++p) value += (*p - '0') * (unit /= 10), any = true;
    }
    if (p < end && (*p == 'e' || *p == 'E')) {
      int e = 0, es = 1;
      if (++p < end && (*p == '-' || *p == '+')) es = *p++ == '-' ? -1 : 1;
      while (p < end && *p >= '0' && *p <= '9' && e < 400) e = e * 10 + (*p++ - '0');
      value *= std::pow(10.0, es * e);
    }
    ok &= any;
    return sign * value;
  }

  void Skip(int depth = 0) {
    Space();
    if (p >= end || depth > 32) { ok = false; return; }
    if (*p == '"') { Text(); return; }
    if (*p == '{' || *p == '[') {
      const char close = *p == '{' ? '}' : ']';
      const bool object = *p++ == '{';
      if (Take(close)) return;
      do {
        if (object) Text(), Need(':');
        if (ok) Skip(depth + 1);
      } while (ok && Take(','));
      Need(close);
      return;
    }
    const char* from = p;
    while (p < end && *p != ',' && *p != '}' && *p != ']' && *p != ' ' && *p != '\n' && *p != '\r') ++p;
    ok &= p != from;
  }

  template <typename Fn>
  void Members(Fn member) {
    Need('{');
    if (!ok || Take('}')) return;
    do {
      const std::wstring name = Text();
      Need(':');
      if (ok) member(name);
    } while (ok && Take(','));
    Need('}');
  }

  template <typename Fn>
  void Items(Fn item) {
    Need('[');
    if (!ok || Take(']')) return;
    do item(); while (ok && Take(','));
    Need(']');
  }
};

}  // namespace

bool ReadPresets(const std::string& json, std::vector<Ease>& out) {
  Reader r{json.data(), json.data() + json.size()};
  if (json.size() >= 3 && json.compare(0, 3, "\xef\xbb\xbf") == 0) r.p += 3;
  bool found = false;
  std::vector<Ease> read;
  r.Members([&](const std::wstring& name) {
    if (name != L"presets") return r.Skip();
    found = true;
    r.Items([&] {
      Ease e;
      r.Members([&](const std::wstring& member) {
        if (member == L"name") {
          e.name = r.Text().substr(0, 60);
        } else if (member == L"nodes") {
          r.Items([&] {
            double v[6] = {};
            int n = 0;
            r.Items([&] { const double x = r.Real(); if (n < 6) v[n] = x; ++n; });
            r.ok &= n == 6;
            EaseNode node;
            node.time = v[0]; node.value = v[1];
            node.influence[0] = v[2]; node.velocity[0] = v[3];
            node.influence[1] = v[4]; node.velocity[1] = v[5];
            e.nodes.push_back(node);
          });
        } else {
          r.Skip();
        }
      });
      if (r.ok && !e.name.empty() && ValidEaseShape(e) && read.size() < kMaxPresets) read.push_back(e);
    });
  });
  if (!r.ok || !found) return false;
  out = read;
  return true;
}

}  // namespace albert_live
