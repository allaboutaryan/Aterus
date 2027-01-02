#pragma once

#include <AterusHighlights/HybridAterusHighlightsSpec.hpp>

namespace margelo::nitro::app::t3highlights {

class HybridAterusHighlights : public HybridAterusHighlightsSpec {
public:
  HybridAterusHighlights() = default;

  std::optional<ArrayBuffer> tokenize(const std::string& source, double language) override;
};

} // namespace margelo::nitro::app::t3highlights
