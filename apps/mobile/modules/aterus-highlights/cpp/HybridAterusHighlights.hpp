#pragma once

#include "HybridAterusHighlightsSpec.hpp"

namespace margelo::nitro::t3highlights {

class HybridAterusHighlights : public HybridAterusHighlightsSpec {
public:
  HybridAterusHighlights() : HybridObject(TAG) {}

  std::optional<std::shared_ptr<ArrayBuffer>> tokenize(SourceText source,
                                                       double language) override;
};

} // namespace margelo::nitro::t3highlights
