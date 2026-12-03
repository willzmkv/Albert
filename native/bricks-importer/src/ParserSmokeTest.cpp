#include "AlbertBricksParser.hpp"

#include <iostream>
#include <string>

#define REQUIRE_TRUE(cond)                                                     \
  do {                                                                         \
    if (!(cond)) {                                                             \
      std::cerr << "Assertion failed: " #cond << " (line " << __LINE__ << ")\n"; \
      return 1;                                                                \
    }                                                                          \
  } while (0)

int main() {
  const std::string sampleJson = R"JSON({
    "streams": [
      {
        "hasVideo": true,
        "hasAudio": true,
        "videoFrameRate": 60000,
        "videoFrameRateDivisor": 1001,
        "videoFrameCount": 180
      }
    ]
  })JSON";

  albert::BricksStreamSpec spec;
  const bool parsedValid = albert::ParseBricksJson(sampleJson, spec);
  REQUIRE_TRUE(parsedValid);
  REQUIRE_TRUE(spec.hasVideo == true);
  REQUIRE_TRUE(spec.hasAudio == true);
  REQUIRE_TRUE(spec.videoFrameRate == 60000);
  REQUIRE_TRUE(spec.videoFrameRateDivisor == 1001);
  REQUIRE_TRUE(spec.videoFrameCount == 180);

  albert::BricksStreamSpec invalidSpec;
  const bool parsedInvalid = albert::ParseBricksJson("{}", invalidSpec);
  REQUIRE_TRUE(!parsedInvalid);

  std::cout << "albert_bricks_parser_test OK (fps=" << spec.videoFrameRate << "/"
            << spec.videoFrameRateDivisor << ", frames=" << spec.videoFrameCount << ")\n";
  return 0;
}
