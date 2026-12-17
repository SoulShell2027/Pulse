// Build and run on macOS with Command Line Tools. No service, browser,
// permissions, defaults or application event loop are needed by these tests.
// clang -mmacosx-version-min=12.0 -framework Cocoa -Wall -Werror -O2 -fobjc-arc scripts/test-mac-launcher.m -o "$TMPDIR/pulse-menu-tests"
// "$TMPDIR/pulse-menu-tests"
#import <Cocoa/Cocoa.h>
#include <assert.h>
#include <stdio.h>
#define main pulseLauncherMain
#import "../deploy/macos/Launcher.m"
#undef main

static void testMenuIcon(void) {
    NSImage *image = [[NSImage alloc] initWithSize:NSMakeSize(18, 18)];
    for (NSInteger px = 18; px <= 36; px += 18) {
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
            pixelsWide:px pixelsHigh:px bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
            isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
        rep.size = image.size;
        [image addRepresentation:rep];
    }
    NSImage *icon = pulseMenuIcon(image);
    assert(icon == image && [icon isTemplate] && NSEqualSizes(icon.size, NSMakeSize(18, 18)));
    assert(icon.representations.count == 2 && [icon.accessibilityDescription isEqual:@"Pulse"]);
    assert(pulseMenuIcon(nil) != nil);
}

static NSData *fixture(NSDictionary *system, id cards) {
    NSDictionary *payload = @{@"live":@{@"time":@123456000, @"system":system, @"gpus":cards}};
    return [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
}

static void testSnapshot(void) {
    NSDictionary *system = @{@"unifiedMemory":@YES, @"total":@24, @"thermalPressure":@"nominal",
        @"values":@{@"cpu":@0, @"ram":@6, @"cpuPower":@1.5, @"anePower":@0, @"cpuTemp":@61.5}};
    NSArray *gpus = @[@{@"unified":@YES, @"values":@{@"gpu":@34, @"power":@0.004, @"temp":@54}}];
    NSData *data = fixture(system, gpus);
    PulseSample *s = [PulseSample decode:data now:123457];
    assert(s.unified && [s.cpu isEqual:@0] && [s.gpu isEqual:@34]);
    assert([s.memory isEqual:@25] && [s.memoryText isEqual:@"6.0 / 24.0 GiB"]);
    assert([s.cpuWatts isEqual:@"1.5 W"] && [s.gpuWatts isEqual:@"0.004 W"]);
    assert([s.aneWatts isEqual:@"0.0 W"] && [watts(@0.0002, nil) isEqual:@"<0.001 W"]);
    assert([s.cpuTemp isEqual:@61.5] && [s.gpuTemp isEqual:@54]);
    assert([pressureLabel(s.pressure) isEqual:@"正常"]);
    assert([PulseSample decode:data now:123469] == nil);
    assert([PulseSample decode:data now:123452] == nil);
    assert([PulseSample decode:nil now:123456] == nil);
    assert([PulseSample decode:[NSMutableData dataWithLength:snapshotLimit+1] now:123456] == nil);
    assert([PulseSample decode:[@"{}" dataUsingEncoding:NSUTF8StringEncoding] now:123456] == nil);
    assert([PulseSample decode:fixture(@{@"values":NSNull.null}, @[]) now:123456] == nil);
}

static void testAbsence(void) {
    NSDictionary *sys = @{@"total":@0, @"values":@{@"cpu":@NO, @"ram":@0, @"cpuPower":@(-1)},
        @"capabilities":@{@"power":@"permission", @"gpuPower":@"disabled", @"ane":@"unsupported"}};
    PulseSample *s = [PulseSample decode:fixture(sys, NSNull.null) now:123456];
    assert(s && !s.unified && !s.cpu && !s.gpu && !s.memory);
    assert([s.memoryText isEqual:@"0.0 GiB"]);
    assert([s.cpuWatts isEqual:@"需授权"] && [s.gpuWatts isEqual:@"已停用"]);
    assert([s.aneWatts isEqual:@"不支持"] && [degrees(s.cpuTemp) isEqual:@"—"]);
    assert(!measurement(NSNull.null,100) && !measurement(@"40",100));
    assert(!measurement(@101,100) && !measurement(@(NAN),100));
    assert([percent(nil) isEqual:@"—"] && [percent(@0) isEqual:@"0%"]);
    sys = @{@"total":@24, @"values":@{@"ram":@25}};
    s = [PulseSample decode:fixture(sys, @[NSNull.null]) now:123456];
    assert(!s.memory && [s.memoryText isEqual:@"—"] && !s.gpu);
}

static void push(PulseHeat *h, int t, NSNumber *cpu, NSNumber *gpu, NSString *pressure) {
    PulseSample *s = [PulseSample new];
    s.time = t;
    s.cpuTemp = cpu;
    s.gpuTemp = gpu;
    s.pressure = pressure;
    [h update:s enabled:YES];
}
static void testWarnings(void) {
    PulseHeat *h = [PulseHeat new];
    for (int i=0;i<4;++i) push(h, 1, @88, nil, nil);
    push(h, 2, @89, nil, nil);
    assert(!h.warning);
    push(h, 3, @85, nil, nil);
    assert([h.warning isEqual:@"CPU 温度较高"]);
    for (int i=4;i<=7;++i) push(h,i,@82,nil,nil);
    push(h,8,@78,nil,nil);
    push(h,9,@80,nil,nil);
    assert(h.warning);
    push(h,10,@80,nil,nil);
    assert(!h.warning);
    // Alternating hot channels, repeated data and long gaps cannot accumulate.
    push(h,11,nil,@90,nil);
    push(h,12,@90,nil,nil);
    push(h,13,nil,@90,nil);
    push(h,14,nil,@90,nil);
    assert(!h.warning);
    push(h,40,nil,@90,nil);
    assert(!h.warning);
    push(h,41,nil,@90,nil);
    push(h,42,nil,@90,nil);
    assert([h.warning isEqual:@"GPU 温度较高"]);
    [h update:nil enabled:YES];
    assert(!h.warning);
    push(h,43,nil,nil,@"critical");
    push(h,44,nil,nil,@"serious");
    push(h,45,nil,nil,@"critical");
    assert([h.warning isEqual:@"系统热压力较高"]);
    [h update:nil enabled:NO];
    assert(!h.warning);
    PulseSample *s = [PulseSample new];
    s.cpuTemp = @95;
    for (int t=100;t<105;++t) {
        s.time = t;
        [h update:s enabled:NO];
    }
    assert(!h.warning);
}

int main(void) {
    @autoreleasepool {
        testMenuIcon();
        testSnapshot();
        testAbsence();
        testWarnings();
        puts("Pulse native menu tests passed");
    }
    return 0;
}
