#import <React/RCTUIManager.h>
#import <React/RCTViewManager.h>

@interface AterusSourceTextManager : RCTViewManager
@end

@implementation AterusSourceTextManager

RCT_EXPORT_MODULE(AterusSourceText)

- (UIView *)view {
  return [[UIView alloc] init];
}

@end

@interface AterusSourceTextRunManager : RCTViewManager
@end

@implementation AterusSourceTextRunManager

RCT_EXPORT_MODULE(AterusSourceTextRun)

- (UIView *)view {
  return nil;
}

@end
