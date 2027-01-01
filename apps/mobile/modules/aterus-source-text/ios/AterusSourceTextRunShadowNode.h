#pragma once

#include <react/renderer/components/AterusSourceTextSpec/EventEmitters.h>
#include <react/renderer/components/AterusSourceTextSpec/Props.h>
#include <react/renderer/components/AterusSourceTextSpec/States.h>
#include <react/renderer/components/view/ConcreteViewShadowNode.h>

namespace facebook::react {
extern const char AterusSourceTextRunComponentName[];

using AterusSourceTextRunShadowNode =
    ConcreteViewShadowNode<AterusSourceTextRunComponentName, AterusSourceTextRunProps,
                           AterusSourceTextRunEventEmitter, AterusSourceTextRunState>;
} // namespace facebook::react
