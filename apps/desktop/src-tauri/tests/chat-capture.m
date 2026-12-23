// Linked only by the isolated debug desktop acceptance build.
#import <WebKit/WebKit.h>
void chat_snapshot(void *raw, const char *filename) {
    WKWebView *view = (__bridge WKWebView *)raw;
    NSString *path = [NSString stringWithUTF8String:filename];
    [view takeSnapshotWithConfiguration:nil completionHandler:^(NSImage *image, NSError *error) {
        NSBitmapImageRep *rep = image ? [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation] : nil;
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        BOOL ok = [png writeToFile:path atomically:YES];
        fprintf(stderr, "WKWebView %ld x %ld png=%d %s\n", (long)rep.pixelsWide, (long)rep.pixelsHigh, ok, path.UTF8String);
    }];
}
