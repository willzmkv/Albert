#pragma once
#include "abi.hpp"
#include "builds.hpp"
#include "curve.hpp"

namespace albert_live {

void BindPremiere(uint8_t* base, const PremiereBuild* build);

// All of these run on Premiere's main thread. They return null, or why not.
const char* ReadCurve(const InterfaceRef& param, Curve& out);
const char* CommitCurve(const InterfaceRef& param, const Curve& before, const Curve& after);

uint8_t* PremiereCode(CodeId id);

}  // namespace albert_live
