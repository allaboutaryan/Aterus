#import "AterusSourceTextRun.h"
#import <React/RCTFabricComponentsPlugins.h>
#import "AterusSourceTextRunComponentDescriptor.h"
#import <react/renderer/components/AterusSourceTextSpec/Props.h>
#import <react/renderer/components/AterusSourceTextSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface AterusSourceTextRun () <RCTAterusSourceTextRunViewProtocol>

@end

@implementation AterusSourceTextRun {
  NSString *_text;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<
      AterusSourceTextRunComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps =
        std::make_shared<const AterusSourceTextRunProps>();
    _props = defaultProps;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props
           oldProps:(Props::Shared const &)oldProps {
  const auto &oldViewProps =
      *std::static_pointer_cast<AterusSourceTextRunProps const>(_props);
  const auto &newViewProps =
      *std::static_pointer_cast<AterusSourceTextRunProps const>(props);

  if (newViewProps.text != oldViewProps.text) {
    NSString *text = [NSString stringWithUTF8String:newViewProps.text.c_str()];
    _text = text;
  }

  [super updateProps:props oldProps:oldProps];
}

+ (BOOL)shouldBeRecycled {
  return NO;
}

Class<RCTComponentViewProtocol> AterusSourceTextRunCls(void) {
  return AterusSourceTextRun.class;
}

@end
