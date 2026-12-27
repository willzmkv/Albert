#pragma once
#include "abi.hpp"
#include "builds.hpp"
#include "curve.hpp"

#include <string>

namespace albert_live {

void BindPremiere(uint8_t* base, const PremiereBuild* build);

// All of these run on Premiere's main thread. They return null, or why not.
const char* ReadCurve(const InterfaceRef& param, Curve& out);
// Makes the property hold exactly the keys of `after`, as one undo step.
const char* CommitCurve(const InterfaceRef& param, const Curve& before, const Curve& after);
std::wstring PropertyName(const InterfaceRef& param);

uint8_t* PremiereCode(CodeId id);

}  // namespace albert_live
