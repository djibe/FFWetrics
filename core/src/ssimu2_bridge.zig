// C ABI wrapper around the vendored fssimu2 SSIMULACRA2 implementation.
//
// Upstream: https://github.com/gianni-rosato/fssimu2 (tag 0.2.0,
// commit 9883fc89c5bd2c647abe788fa29e44247d9f69d3), Apache-2.0.
// The vendored Zig sources live in src/fssimu2/ and are unmodified.
//
// Unlike the upstream public `ssimulacra2_score()` entry point, this wrapper
// owns one reusable Workspace per analysis so each frame does not allocate
// hundreds of megabytes of temporary buffers.

const std = @import("std");
const ssimu2 = @import("fssimu2/ssimulacra2.zig");

pub const FwSsimu2Error = enum(c_int) {
    ok = 0,
    invalid_argument = 1,
    out_of_memory = 2,
};

const Bridge = struct {
    workspace: ssimu2.Workspace,
};

export fn fw_ssimu2_version() callconv(.c) [*:0]const u8 {
    return "fssimu2-0.2.0";
}

export fn fw_ssimu2_open(width: c_uint, height: c_uint) callconv(.c) ?*Bridge {
    if (width == 0 or height == 0) return null;

    const allocator = std.heap.c_allocator;
    const ctx = allocator.create(Bridge) catch return null;
    ctx.workspace = ssimu2.Workspace.init(allocator, @intCast(width), @intCast(height)) catch {
        allocator.destroy(ctx);
        return null;
    };
    return ctx;
}

export fn fw_ssimu2_score(
    ctx: ?*Bridge,
    reference: [*]const u8,
    distorted: [*]const u8,
    width: c_uint,
    height: c_uint,
    out_score: *f64,
) callconv(.c) c_int {
    const bridge = ctx orelse return @intFromEnum(FwSsimu2Error.invalid_argument);
    if (bridge.workspace.width != width or bridge.workspace.height != height) {
        return @intFromEnum(FwSsimu2Error.invalid_argument);
    }

    const pixels = @as(usize, width) * @as(usize, height);
    const len = pixels * 3;
    const result = ssimu2.computeSsimu2WithWorkspace(
        &bridge.workspace,
        reference[0..len],
        distorted[0..len],
        @intCast(width),
        @intCast(height),
        3,
        null,
    );

    if (result) |value| {
        out_score.* = value;
        return @intFromEnum(FwSsimu2Error.ok);
    } else |err| return switch (err) {
        error.InvalidChannelCount => @intFromEnum(FwSsimu2Error.invalid_argument),
        error.OutOfMemory => @intFromEnum(FwSsimu2Error.out_of_memory),
    };
}

export fn fw_ssimu2_close(ctx: ?*Bridge) callconv(.c) void {
    const bridge = ctx orelse return;
    const allocator = std.heap.c_allocator;
    bridge.workspace.deinit();
    allocator.destroy(bridge);
}
