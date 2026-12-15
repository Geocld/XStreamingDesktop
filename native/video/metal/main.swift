// Import runs in a separate process. The bridge only reads validated cache files.
import Foundation
import LSFGCore
import Metal

func prepare(dll: URL) throws {
    guard let device = MTLCreateSystemDefaultDevice() else { throw LSFGError.metal("no GPU") }
    let cache = try LSFGKernels.cacheDirectory(forDLL: dll)
    let ids = LSFG31Shaders.allIDs(fp16: true, performance: false)
    if (try? LSFGKernels(runtimeDirectory: cache, ids: ids, device: device)) != nil { return }

    let shaders = try LSFGShaderLibrary(dll: dll).spirv
    var sources = [UInt32: MetalSource]()
    for id in ids {
        var group = [UInt32](repeating: 0, count: 3)
        guard let bytes = shaders[id], let text = bytes.withUnsafeBytes({
            translate_shader($0.baseAddress, $0.count, id, &group)
        }) else { throw LSFGError.metal("unsupported LSFG shader \(id)") }
        defer { free(text) }
        let code = String(cString: text).replacingOccurrences(of: "[[clang::optnone]] ", with: "")
        sources[id] = MetalSource(code: code, group: group)
    }
    _ = try LSFGKernels(sources: sources, ids: ids, device: device)
    try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
    try JSONEncoder().encode(sources).write(to: cache.appending(path: LSFGKernels.sourceName), options: .atomic)
}

guard CommandLine.arguments.count == 2 else { exit(2) }
do { try prepare(dll: URL(fileURLWithPath: CommandLine.arguments[1])) }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
