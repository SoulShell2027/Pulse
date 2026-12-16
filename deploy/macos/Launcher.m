#import <Cocoa/Cocoa.h>
#include <arpa/inet.h>
#include <unistd.h>

static NSString * const base = @"http://127.0.0.1:9610/";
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

@interface PulseDelegate : NSObject <NSApplicationDelegate, NSURLSessionTaskDelegate>
@property(strong) NSStatusItem *item;
@property(strong) NSTask *monitor;
@property BOOL quitting;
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
                    [self openDashboard:nil];
                    [NSApp terminate:nil];
                } else {
                    [self fail:@"无法使用本机端口 9610。请检查端口占用情况，再打开 Pulse。"];
                }
            });
        }] resume];
        [client finishTasksAndInvalidate];
        return;
    }
    self.item = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
    self.item.button.toolTip = @"Pulse";
    NSImage *mark = [NSImage imageWithSystemSymbolName:@"waveform.path.ecg" accessibilityDescription:@"Pulse"];
    if (mark) self.item.button.image = mark;
    else self.item.button.title = @"Pulse";
    NSMenu *menu = [NSMenu new];
    NSString *version = [NSBundle.mainBundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    NSString *title = version.length ? [@"Pulse  " stringByAppendingString:version] : @"Pulse";
    [menu addItemWithTitle:title action:NULL keyEquivalent:@""];
    [menu addItem:NSMenuItem.separatorItem];
    NSMenuItem *open = [menu addItemWithTitle:@"打开看板" action:@selector(openDashboard:) keyEquivalent:@"o"];
    open.target = self;
    NSMenuItem *quit = [menu addItemWithTitle:@"退出 Pulse" action:@selector(terminate:) keyEquivalent:@"q"];
    quit.target = NSApp;
    self.item.menu = menu;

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
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
    if (self.monitor.running && !self.quitting) [self openDashboard:nil];
    return NO;
}
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)app {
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
