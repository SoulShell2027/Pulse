#import <Cocoa/Cocoa.h>
#include <arpa/inet.h>
#include <unistd.h>
#include <float.h>
#include <math.h>

static NSString * const base = @"http://127.0.0.1:9610/";

// Keep both bundle representations so AppKit can switch scales when the
// menu bar moves between displays. The system chooses the foreground color.
static NSImage *pulseMenuIcon(NSImage *image) {
    if (![image isValid])
        return [NSImage imageWithSystemSymbolName:@"waveform.path.ecg" accessibilityDescription:@"Pulse"];
    image.size = NSMakeSize(18, 18);
    image.template = YES;
    image.accessibilityDescription = @"Pulse";
    return image;
}

static BOOL portAvailable(void) {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return NO;
    int yes = 1;
    setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof(yes));
    struct sockaddr_in addr = {0};
    addr.sin_len = sizeof(addr);
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(9610);
    BOOL ok = bind(fd, (struct sockaddr *)&addr, sizeof(addr)) == 0;
    close(fd);
    return ok;
}

// The menu reads the same loopback feed as the dashboard. Keep only the
// metrics needed by the UI. The response also contains history and processes.
static NSString * const metricPreference = @"Pulse.MenuMetric";
static NSString * const heatPreference = @"Pulse.ThermalWarnings";
static const NSUInteger snapshotLimit = 2 * 1024 * 1024;

static NSDictionary *object(id value) {
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}
static NSNumber *measurement(id value, double maximum) {
    if (![value isKindOfClass:NSNumber.class] ||
        CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) return nil;
    double n = [value doubleValue];
    return isfinite(n) && n >= 0 && n <= maximum ? value : nil;
}
static NSString *percent(NSNumber *n) {
    return n ? [NSString stringWithFormat:@"%.0f%%", n.doubleValue] : @"—";
}
static NSString *watts(NSNumber *n, id capability) {
    if (!n) {
        if ([capability isEqual:@"permission"]) return @"需授权";
        if ([capability isEqual:@"disabled"]) return @"已停用";
        if ([capability isEqual:@"unsupported"]) return @"不支持";
        return @"—";
    }
    double w = n.doubleValue;
    if (w > 0 && w < 0.001) return @"<0.001 W";
    if (w > 0 && w < 1) return [NSString stringWithFormat:@"%.3f W", w];
    return [NSString stringWithFormat:@"%.1f W", w];
}
static NSString *degrees(NSNumber *n) {
    return n ? [NSString stringWithFormat:@"%.1f °C", n.doubleValue] : @"—";
}
static NSString *pressureLabel(NSString *value) {
    if (!value) return @"—";
    return @{@"nominal":@"正常", @"fair":@"轻度", @"serious":@"较高", @"critical":@"严重"}[value] ?: @"—";
}

@interface PulseSample : NSObject
@property NSTimeInterval time;
@property BOOL unified;
@property(strong) NSNumber *cpu;
@property(strong) NSNumber *gpu;
@property(strong) NSNumber *memory;
@property(strong) NSNumber *cpuTemp;
@property(strong) NSNumber *gpuTemp;
@property(copy) NSString *memoryText;
@property(copy) NSString *cpuWatts;
@property(copy) NSString *gpuWatts;
@property(copy) NSString *aneWatts;
@property(copy) NSString *pressure;
+ (instancetype)decode:(NSData *)data now:(NSTimeInterval)now;
@end

@implementation PulseSample
+ (instancetype)decode:(NSData *)data now:(NSTimeInterval)now {
    if (!data.length || data.length > snapshotLimit) return nil;
    NSDictionary *root = object([NSJSONSerialization JSONObjectWithData:data options:0 error:nil]);
    NSDictionary *live = object(root[@"live"]), *sys = object(live[@"system"]);
    NSDictionary *values = object(sys[@"values"]), *caps = object(sys[@"capabilities"]);
    // Wall-clock skew is bounded because this process only polls loopback.
    NSNumber *stamp = measurement(live[@"time"], DBL_MAX);
    NSTimeInterval seconds = stamp.doubleValue / 1000;
    if (!values || seconds <= 0 || now - seconds > 12 || seconds - now > 3) return nil;
    NSArray *gpus = [live[@"gpus"] isKindOfClass:NSArray.class] ? live[@"gpus"] : nil;
    NSDictionary *card = object(gpus.firstObject);
    NSDictionary *graphics = object(card[@"values"]);
    PulseSample *s = [PulseSample new];
    s.time = seconds;
    s.cpu = measurement(values[@"cpu"], 100);
    s.gpu = measurement(graphics[@"gpu"], 100);
    s.unified = [sys[@"unifiedMemory"] isEqual:@YES] || [card[@"unified"] isEqual:@YES];
    NSNumber *total = measurement(sys[@"total"], DBL_MAX);
    NSNumber *used = measurement(values[@"ram"], total.doubleValue > 0 ? total.doubleValue : DBL_MAX);
    if (used && total.doubleValue > 0) {
        s.memory = @(100 * (used.doubleValue / total.doubleValue));
        s.memoryText = [NSString stringWithFormat:@"%.1f / %.1f GiB", used.doubleValue, total.doubleValue];
    } else {
        s.memoryText = used ? [NSString stringWithFormat:@"%.1f GiB", used.doubleValue] : @"—";
    }
    s.cpuWatts = watts(measurement(values[@"cpuPower"], DBL_MAX), caps[@"power"]);
    s.gpuWatts = watts(measurement(graphics[@"power"], DBL_MAX), caps[@"gpuPower"]);
    s.aneWatts = watts(measurement(values[@"anePower"], DBL_MAX), caps[@"ane"]);
    s.cpuTemp = measurement(values[@"cpuTemp"], 150);
    s.gpuTemp = measurement(graphics[@"temp"], 150);
    if ([sys[@"thermalPressure"] isKindOfClass:NSString.class]) s.pressure = sys[@"thermalPressure"];
    return s;
}
@end

// Each channel must qualify on three distinct recent samples. Hysteresis and
// a separate recovery streak keep a single noisy sample from flipping the icon.
typedef struct {
    BOOL active;
    unsigned count;
} HeatState;

static BOOL observeHeat(HeatState *state, BOOL known, BOOL high, BOOL clear) {
    if (!known) {
        *state = (HeatState){0};
    } else if (state->active ? clear : high) {
        if (++state->count >= 3) {
            state->active = !state->active;
            state->count = 0;
        }
    } else {
        state->count = 0;
    }
    return state->active;
}
static BOOL observeTemperature(HeatState *state, NSNumber *value) {
    return observeHeat(state, value != nil, value.doubleValue >= 85, value.doubleValue <= 80);
}

@interface PulseHeat : NSObject
@property(copy) NSString *warning;
- (void)update:(PulseSample *)sample enabled:(BOOL)enabled;
@end

@implementation PulseHeat {
    NSTimeInterval _last;
    HeatState _cpu, _gpu, _thermal;
}
- (void)update:(PulseSample *)sample enabled:(BOOL)enabled {
    if (!enabled || !sample || sample.time < _last || sample.time - _last > 12) {
        _cpu = _gpu = _thermal = (HeatState){0};
        self.warning = nil;
        _last = 0;
    }
    if (!enabled || !sample || sample.time == _last) return;
    _last = sample.time;
    BOOL cpu = observeTemperature(&_cpu, sample.cpuTemp);
    BOOL gpu = observeTemperature(&_gpu, sample.gpuTemp);
    BOOL high = [sample.pressure isEqual:@"serious"] || [sample.pressure isEqual:@"critical"];
    BOOL normal = [sample.pressure isEqual:@"nominal"] || [sample.pressure isEqual:@"fair"];
    BOOL thermal = observeHeat(&_thermal, high || normal, high, normal);
    self.warning = cpu ? @"CPU 温度较高" : gpu ? @"GPU 温度较高" : thermal ? @"系统热压力较高" : nil;
}
@end

// A utility panel stays visible alongside the app being monitored. Native
// labels, indicators and system colours follow the user's current appearance.
static NSTextField *label(NSView *parent, NSRect frame, NSString *text, CGFloat size, BOOL value) {
    NSTextField *field = [NSTextField labelWithString:text];
    field.frame = frame;
    field.font = value ? [NSFont monospacedDigitSystemFontOfSize:size weight:NSFontWeightMedium]
                       : [NSFont systemFontOfSize:size weight:NSFontWeightRegular];
    field.textColor = value ? NSColor.labelColor : NSColor.secondaryLabelColor;
    field.lineBreakMode = NSLineBreakByTruncatingTail;
    [parent addSubview:field];
    return field;
}

@interface PulsePanel : NSPanel
@property(copy) NSArray<NSTextField *> *numbers;
@property(copy) NSArray<NSProgressIndicator *> *bars;
@property(copy) NSArray<NSTextField *> *rails;
@property(strong) NSTextField *memoryTitle;
@property(strong) NSTextField *temperature;
@property(strong) NSTextField *status;
- (instancetype)initWithTarget:(id)target action:(SEL)action;
- (void)displaySample:(PulseSample *)sample status:(NSString *)status warning:(BOOL)warning;
@end

@implementation PulsePanel
- (instancetype)initWithTarget:(id)target action:(SEL)action {
    NSWindowStyleMask style = NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskUtilityWindow;
    self = [super initWithContentRect:NSMakeRect(0, 0, 342, 320) styleMask:style backing:NSBackingStoreBuffered defer:NO];
    if (!self) return nil;
    self.title = @"Pulse · 本机仪表";
    self.floatingPanel = YES;
    self.hidesOnDeactivate = NO;
    self.releasedWhenClosed = NO;
    self.movableByWindowBackground = YES;
    self.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace | NSWindowCollectionBehaviorFullScreenAuxiliary;
    NSView *view = self.contentView;
    NSMutableArray *numbers = [NSMutableArray array];
    NSMutableArray *bars = [NSMutableArray array];
    NSMutableArray *rails = [NSMutableArray array];
    NSArray *titles = @[@"CPU", @"GPU", @"内存"];
    NSArray *powerTitles = @[@"CPU 功耗", @"GPU 功耗", @"ANE 功耗"];
    for (NSInteger i = 0; i < 3; ++i) {
        CGFloat y = 281 - i * 49;
        NSTextField *name = label(view, NSMakeRect(20, y, 84, 21), titles[i], 13, NO);
        if (i == 2) self.memoryTitle = name;
        NSTextField *number = label(view, NSMakeRect(106, y, 216, 22), @"—", 15, YES);
        number.alignment = NSTextAlignmentRight;
        [numbers addObject:number];
        NSProgressIndicator *bar = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(20, y - 13, 302, 10)];
        bar.style = NSProgressIndicatorStyleBar;
        bar.indeterminate = NO;
        bar.controlSize = NSControlSizeSmall;
        bar.minValue = 0;
        bar.maxValue = 100;
        [bar setAccessibilityLabel:titles[i]];
        [view addSubview:bar];
        [bars addObject:bar];
        CGFloat x = 20 + i * 104;
        label(view, NSMakeRect(x, 129, 94, 19), powerTitles[i], 12, NO);
        [rails addObject:label(view, NSMakeRect(x, 105, 99, 23), @"—", 15, YES)];
    }
    self.numbers = numbers;
    self.bars = bars;
    self.rails = rails;
    for (NSNumber *y in @[@155, @93]) {
        NSBox *line = [[NSBox alloc] initWithFrame:NSMakeRect(20, y.doubleValue, 302, 1)];
        line.boxType = NSBoxSeparator;
        [view addSubview:line];
    }
    self.temperature = label(view, NSMakeRect(20, 62, 302, 20), @"", 12, YES);
    self.status = label(view, NSMakeRect(20, 20, 193, 20), @"", 12, NO);
    NSButton *open = [NSButton buttonWithTitle:@"打开看板" target:target action:action];
    open.frame = NSMakeRect(217, 13, 111, 33);
    [view addSubview:open];
    [self center];
    [self setFrameAutosaveName:@"Pulse.Meters"];
    return self;
}
- (void)displaySample:(PulseSample *)s status:(NSString *)status warning:(BOOL)warning {
    self.memoryTitle.stringValue = s.unified ? @"统一内存" : @"内存";
    self.numbers[0].stringValue = percent(s.cpu);
    self.numbers[1].stringValue = percent(s.gpu);
    self.numbers[2].stringValue = s.memory ?
        [NSString stringWithFormat:@"%@ · %@", s.memoryText, percent(s.memory)] : (s.memoryText ?: @"—");
    for (NSInteger i = 0; i < 3; ++i) {
        NSNumber *value = i == 0 ? s.cpu : i == 1 ? s.gpu : s.memory;
        self.bars[i].hidden = !value;
        self.bars[i].doubleValue = value.doubleValue;
    }
    self.rails[0].stringValue = s.cpuWatts ?: @"—";
    self.rails[1].stringValue = s.gpuWatts ?: @"—";
    self.rails[2].stringValue = s.aneWatts ?: @"—";
    self.temperature.stringValue = [NSString stringWithFormat:@"CPU %@    GPU %@    热压力 %@",
        degrees(s.cpuTemp), degrees(s.gpuTemp), pressureLabel(s.pressure)];
    self.status.stringValue = status;
    self.status.textColor = warning ? NSColor.systemOrangeColor : NSColor.secondaryLabelColor;
}
@end

@interface PulseDelegate : NSObject <NSApplicationDelegate, NSURLSessionTaskDelegate, NSMenuDelegate>
@property(strong) NSStatusItem *item;
@property(strong) NSTask *monitor;
@property(strong) NSMenuItem *panelItem;
@property(strong) NSMenuItem *warningItem;
@property(strong) NSMenu *choices;
@property(copy) NSArray<NSMenuItem *> *summary;
@property(strong) NSImage *normalIcon;
@property(strong) NSImage *hotIcon;
@property(strong) PulsePanel *panel;
@property(strong) NSURLSession *client;
@property(strong) NSTimer *timer;
@property(strong) PulseSample *sample;
@property(strong) PulseHeat *heat;
@property BOOL reading;
@property BOOL quitting;
@property BOOL seen;
@end

@implementation PulseDelegate
- (void)openDashboard:(id)sender {
    [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:base]];
}
- (void)fail:(NSString *)reason {
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"Pulse 未能启动";
    alert.informativeText = reason;
    [alert addButtonWithTitle:@"好"];
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 140000
    if (@available(macOS 14.0, *)) [NSApp activate];
    else
#endif
        [NSApp activateIgnoringOtherApps:YES];
    [alert runModal];
    [NSApp terminate:nil];
}
// A different application occupying the port must not redirect this local probe.
- (void)URLSession:(NSURLSession *)session
              task:(NSURLSessionTask *)task
    willPerformHTTPRedirection:(NSHTTPURLResponse *)response
        newRequest:(NSURLRequest *)request
 completionHandler:(void (^)(NSURLRequest *))completionHandler {
    completionHandler(nil);
}
- (void)displayReadings {
    PulseSample *s = self.sample;
    NSString *warning = self.heat.warning;
    NSString *status = warning;
    if (!s) status = self.seen ? @"本机数据已中断" : @"等待本机采样";
    else if (!warning) {
        NSString *clock = [NSDateFormatter localizedStringFromDate:[NSDate dateWithTimeIntervalSince1970:s.time]
            dateStyle:NSDateFormatterNoStyle timeStyle:NSDateFormatterMediumStyle];
        status = [@"采样于 " stringByAppendingString:clock];
    }
    NSString *memory = s.unified ? @"统一内存" : @"内存";
    NSString *cpu = [@"CPU " stringByAppendingString:percent(s.cpu)];
    NSString *gpu = [@"GPU " stringByAppendingString:percent(s.gpu)];
    NSString *used = [@"内存 " stringByAppendingString:percent(s.memory)];
    NSString *power = [@"CPU " stringByAppendingString:s.cpuWatts ?: @"—"];
    NSArray<NSString *> *titles = @[cpu, gpu, used, power, @""];
    NSInteger metric = [NSUserDefaults.standardUserDefaults integerForKey:metricPreference];
    if (metric < 0 || metric >= (NSInteger)titles.count) metric = 0;
    for (NSMenuItem *entry in self.choices.itemArray)
        entry.state = entry.tag == metric ? NSControlStateValueOn : NSControlStateValueOff;
    NSStatusBarButton *button = self.item.button;
    button.image = warning ? (self.hotIcon ?: self.normalIcon) : self.normalIcon;
    button.contentTintColor = warning ? NSColor.systemOrangeColor : nil;
    button.title = (button.image || titles[metric].length) ? titles[metric] : @"Pulse";
    button.imagePosition = button.title.length ? NSImageLeading : NSImageOnly;
    // Reserve space for three digits. The neighbouring menu items stay still.
    self.item.length = metric == 4 && button.image ? NSSquareStatusItemLength : metric == 3 ? 126 : 98;
    button.toolTip = [NSString stringWithFormat:@"Pulse · %@\n%@    %@\n%@  %@",
        status, cpu, gpu, memory, s.memoryText ?: @"—"];
    self.summary[0].title = [NSString stringWithFormat:@"%@     %@", cpu, gpu];
    self.summary[1].title = [NSString stringWithFormat:@"%@  %@", memory, s.memoryText ?: @"—"];
    self.summary[2].title = [NSString stringWithFormat:@"%@     GPU %@", power, s.gpuWatts ?: @"—"];
    self.summary[3].title = status;
    [self.panel displaySample:s status:status warning:warning != nil];
}
- (void)poll {
    if (self.reading || self.quitting || !self.client) return;
    self.reading = YES;
    NSURL *feed = [NSURL URLWithString:[base stringByAppendingString:@"api/snapshot?range=5m&gpu=0"]];
    __weak PulseDelegate *weakSelf = self;
    [[self.client dataTaskWithURL:feed completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        PulseSample *sample = nil;
        if (!error && [response isKindOfClass:NSHTTPURLResponse.class] &&
            [(NSHTTPURLResponse *)response statusCode] == 200 && [response.URL isEqual:feed])
            sample = [PulseSample decode:data now:NSDate.date.timeIntervalSince1970];
        dispatch_async(dispatch_get_main_queue(), ^{
            PulseDelegate *owner = weakSelf;
            if (owner.quitting || !owner.client) return;
            owner.reading = NO;
            owner.sample = sample;
            if (sample) owner.seen = YES;
            [owner.heat update:sample enabled:owner.warningItem.state == NSControlStateValueOn];
            [owner displayReadings];
        });
    }] resume];
}
- (void)chooseMetric:(NSMenuItem *)sender {
    [NSUserDefaults.standardUserDefaults setInteger:sender.tag forKey:metricPreference];
    [self displayReadings];
}
- (void)toggleWarnings:(NSMenuItem *)sender {
    BOOL enabled = sender.state != NSControlStateValueOn;
    sender.state = enabled ? NSControlStateValueOn : NSControlStateValueOff;
    [NSUserDefaults.standardUserDefaults setBool:enabled forKey:heatPreference];
    [self.heat update:nil enabled:NO];
    [self displayReadings];
}
- (void)menuWillOpen:(NSMenu *)menu {
    self.panelItem.title = self.panel.visible ? @"隐藏悬浮仪表" : @"显示悬浮仪表";
    if (self.sample && NSDate.date.timeIntervalSince1970 - self.sample.time > 12) {
        self.sample = nil;
        [self.heat update:nil enabled:NO];
        [self displayReadings];
    }
}
- (void)togglePanel:(id)sender {
    if (self.panel.visible) {
        [self.panel orderOut:nil];
        return;
    }
    if (!self.panel) self.panel = [[PulsePanel alloc] initWithTarget:self action:@selector(openDashboard:)];
    [self displayReadings];
    [self.panel orderFrontRegardless];
    [self poll];
}
- (void)startMeters {
    self.item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    self.normalIcon = pulseMenuIcon([NSBundle.mainBundle imageForResource:@"PulseMenuTemplate"]);
    self.hotIcon = [NSImage imageWithSystemSymbolName:@"exclamationmark.triangle.fill" accessibilityDescription:@"Pulse 热状态提醒"];
    self.item.button.font = [NSFont monospacedDigitSystemFontOfSize:12 weight:NSFontWeightMedium];
    self.heat = [PulseHeat new];
    NSMenu *menu = [NSMenu new];
    menu.delegate = self;
    NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"PulseReleaseVersion"];
    NSString *title = version.length ? [@"Pulse  " stringByAppendingString:version] : @"Pulse";
    [menu addItemWithTitle:title action:NULL keyEquivalent:@""];
    NSMutableArray *summary = [NSMutableArray array];
    for (NSInteger i = 0; i < 4; ++i)
        [summary addObject:[menu addItemWithTitle:@"—" action:NULL keyEquivalent:@""]];
    self.summary = summary;
    [menu addItem:NSMenuItem.separatorItem];
    self.panelItem = [menu addItemWithTitle:@"显示悬浮仪表" action:@selector(togglePanel:) keyEquivalent:@"i"];
    self.panelItem.target = self;
    NSMenuItem *open = [menu addItemWithTitle:@"打开看板" action:@selector(openDashboard:) keyEquivalent:@"o"];
    open.target = self;
    [menu addItem:NSMenuItem.separatorItem];
    NSMenuItem *picker = [menu addItemWithTitle:@"菜单栏显示" action:NULL keyEquivalent:@""];
    self.choices = [[NSMenu alloc] initWithTitle:picker.title];
    NSInteger index = 0;
    for (NSString *label in @[@"CPU 负载", @"GPU 负载", @"内存占用", @"CPU 功耗", @"仅图标"]) {
        NSMenuItem *entry = [self.choices addItemWithTitle:label action:@selector(chooseMetric:) keyEquivalent:@""];
        entry.target = self;
        entry.tag = index++;
    }
    picker.submenu = self.choices;
    self.warningItem = [menu addItemWithTitle:@"高温与热压力提醒" action:@selector(toggleWarnings:) keyEquivalent:@""];
    self.warningItem.target = self;
    self.warningItem.toolTip = @"连续 3 次采样达到 85 °C，或热压力较高，菜单栏会显示提醒。";
    self.warningItem.state = [NSUserDefaults.standardUserDefaults boolForKey:heatPreference] ?
        NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:NSMenuItem.separatorItem];
    if (!self.monitor) [menu addItemWithTitle:@"已连接已有看板，退出后看板继续运行" action:NULL keyEquivalent:@""];
    NSMenuItem *quit = [menu addItemWithTitle:@"退出 Pulse" action:@selector(terminate:) keyEquivalent:@"q"];
    quit.target = NSApp;
    self.item.menu = menu;
    [self displayReadings];

    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    config.timeoutIntervalForResource = 4;
    config.timeoutIntervalForRequest = 3;
    config.HTTPShouldSetCookies = NO;
    config.URLCredentialStorage = nil;
    self.client = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
    __weak PulseDelegate *weakSelf = self;
    self.timer = [NSTimer timerWithTimeInterval:3 repeats:YES block:^(NSTimer *timer) {
        [weakSelf poll];
    }];
    self.timer.tolerance = 0.3;
    [NSRunLoop.mainRunLoop addTimer:self.timer forMode:NSRunLoopCommonModes];
    [self poll];
}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
    if (!portAvailable()) {
        NSURL *health = [NSURL URLWithString:[base stringByAppendingString:@"api/health"]];
        NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:health];
        req.timeoutInterval = 2.0;
        req.cachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
        NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
        config.timeoutIntervalForResource = 3.0;
        NSURLSession *client = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
        [[client dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *err) {
            id obj = !err && data.length && data.length <= 1024 ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            BOOL pulse = [response isKindOfClass:NSHTTPURLResponse.class] &&
                [(NSHTTPURLResponse *)response statusCode] == 200 && [response.URL isEqual:health] &&
                [obj isKindOfClass:NSDictionary.class] && [obj[@"app"] isEqual:@"pulse"];
            dispatch_async(dispatch_get_main_queue(), ^{
                if (pulse) {
                    [self startMeters];
                    [self openDashboard:nil];
                } else {
                    [self fail:@"无法使用本机端口 9610。请检查端口占用情况，再打开 Pulse。"];
                }
            });
        }] resume];
        [client finishTasksAndInvalidate];
        return;
    }
    // Only the task launched by this instance is terminated when its owner quits.
    self.monitor = [NSTask new];
    self.monitor.executableURL = [NSBundle.mainBundle.bundleURL URLByAppendingPathComponent:@"Contents/Helpers/pulse"];
    self.monitor.currentDirectoryURL = [NSURL fileURLWithPath:NSHomeDirectory() isDirectory:YES];
    __weak PulseDelegate *weakSelf = self;
    self.monitor.terminationHandler = ^(NSTask *task) {
        dispatch_async(dispatch_get_main_queue(), ^{
            PulseDelegate *owner = weakSelf;
            if (owner.quitting) [NSApp replyToApplicationShouldTerminate:YES];
            else if (task.terminationStatus != 0)
                [owner fail:@"看板进程已退出。请检查本机端口 9610 和当前用户的历史目录写入权限。"];
            else [NSApp terminate:nil];
        });
    };
    NSError *error = nil;
    if (![self.monitor launchAndReturnError:&error]) [self fail:error.localizedDescription];
    else [self startMeters];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    if (self.item && !self.quitting) [self openDashboard:nil];
    return NO;
}
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)app {
    [self.timer invalidate];
    self.timer = nil;
    [self.client invalidateAndCancel];
    self.client = nil;
    if (!self.monitor.running) return NSTerminateNow;
    if (!self.quitting) {
        self.quitting = YES;
        [self.monitor terminate];
    }
    return NSTerminateLater;
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) PulseDelegate *delegate = [PulseDelegate new];
        app.delegate = delegate;
        [app run];
        return 0;
    }
}
