
// Compiled in the same file as LSFGKernels to reuse its private initializer.
// Only the 2x FP16 quality kernels used by XStreaming are translated.
public struct MetalSource: Codable, Sendable {
    let code: String
    let group: [UInt32]

    public init(code: String, group: [UInt32]) {
        self.code = code
        self.group = group
    }
}

extension LSFGKernels {
    public static let sourceName = "xstreaming-msl-v1.json"

    public init(runtimeDirectory: URL, ids: Set<UInt32>, device: MTLDevice) throws {
        let data = try Data(contentsOf: runtimeDirectory.appending(path: Self.sourceName))
        let sources = try JSONDecoder().decode([UInt32: MetalSource].self, from: data)
        try self.init(sources: sources, ids: ids, device: device)
    }

    public init(sources: [UInt32: MetalSource], ids: Set<UInt32>, device: MTLDevice) throws {
        let built = Mutex<[UInt32: Kernel]>([:])
        let errors = Mutex<[String]>([])
        let jobs = ids.sorted()
        DispatchQueue.concurrentPerform(iterations: jobs.count) { index in
            let id = jobs[index]
            do {
                guard let shader = sources[id], shader.group.count == 3,
                      shader.group.allSatisfy({ (1...1024).contains($0) }) else {
                    throw LSFGError.metal("missing or invalid kernel \(id)")
                }
                let options = MTLCompileOptions()
                options.languageVersion = .version3_0
                let lib = try device.makeLibrary(source: shader.code, options: options)
                guard let fn = lib.makeFunction(name: "lsfg_\(id)") else {
                    throw LSFGError.metal("missing entry point \(id)")
                }
                let pipeline = try device.makeComputePipelineState(function: fn)
                let g = shader.group.map(Int.init)
                guard g[0] * g[1] * g[2] <= pipeline.maxTotalThreadsPerThreadgroup else {
                    throw LSFGError.metal("unsupported threadgroup \(id)")
                }
                let size = MTLSize(width: g[0], height: g[1], depth: g[2])
                built.withLock { $0[id] = Kernel(pipeline: pipeline, threadgroupSize: size) }
            } catch {
                errors.withLock { $0.append(String(describing: error)) }
            }
        }
        if let message = errors.withLock({ $0.first }) { throw LSFGError.metal(message) }
        self.init(device: device, kernels: built.withLock { $0 })
    }
}
