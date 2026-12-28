// ECHO · DDSP VST host helper (macOS)
//
// Renders a WAV file through Magenta's DDSP-VST Audio Unit ("DDSP Effect")
// using a real-time AVAudioEngine graph. This matters: the DDSP Effect plugin
// skips model loading in non-realtime/offline hosts (pedalboard, many offline
// renderers), so an offline host produces silence. A real-time engine makes
// the AU load its embedded timbre model and process audio correctly.
//
// Usage:
//   ddsp-host list
//   ddsp-host render --in input.wav --out output.wav [--model Flute]
//                    [--set harmonics=1.0] [--set pitch_shift=0.5] [--tail 1.5]
//
// --set keys are the plugin's parameter names in snake_case:
//   reverb_wet, output_gain, noise, reverb_size, input_pitch, input_gain,
//   pitch_shift, reverb_damp, harmonics
// Parameter values are the AU's normalized 0..1 values.
//
// Output is always 44.1 kHz 16-bit stereo PCM WAV.

import AVFoundation
import CoreAudio
import Foundation

struct ModelInfo {
    let name: String
    let timestamp: String
}

// Embedded models shipped inside DDSP-VST v1.1.0 (ModelLibrary.cpp order).
// The timestamp is the `export_time` from each model's metadata.json; the
// plugin uses it to pick a model from its serialized state.
let EMBEDDED_MODELS: [ModelInfo] = [
    ModelInfo(name: "Flute", timestamp: "2022-05-09T16:07:00.615584"),
    ModelInfo(name: "Violin", timestamp: "2022-05-09T16:04:53.311059"),
    ModelInfo(name: "Trumpet", timestamp: "2022-05-09T16:11:26.079384"),
    ModelInfo(name: "Saxophone", timestamp: "2022-05-09T16:09:05.106868"),
    ModelInfo(name: "Bassoon", timestamp: "2022-05-09T15:39:37.777625"),
    ModelInfo(name: "Clarinet", timestamp: "2022-05-09T15:46:26.763134"),
    ModelInfo(name: "Melodica", timestamp: "2022-04-20T00:59:59.325761"),
    ModelInfo(name: "Sitar", timestamp: "2022-05-06T05:51:27.761337"),
    ModelInfo(name: "Trombone", timestamp: "2022-05-09T15:55:58.136264"),
    ModelInfo(name: "Tuba", timestamp: "2022-05-09T15:58:27.601625"),
    ModelInfo(name: "Vowels", timestamp: "2022-05-09T16:02:50.215127"),
]

let DEFAULT_PLUGIN = "DDSP Effect"
let OUTPUT_SAMPLE_RATE = 44100.0
let TARGET_CHANNELS: AVAudioChannelCount = 2

func fail(_ message: String, code: Int32 = 1) -> Never {
    let payload: [String: Any] = ["ok": false, "error": message]
    if let data = try? JSONSerialization.data(withJSONObject: payload),
       let text = String(data: data, encoding: .utf8) {
        FileHandle.standardError.write(Data((text + "\n").utf8))
    } else {
        FileHandle.standardError.write(Data((message + "\n").utf8))
    }
    exit(code)
}

func emitJSON(_ object: Any) {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

func findPlugin(named name: String) -> AudioComponentDescription? {
    let manager = AVAudioUnitComponentManager.shared()
    let types: [OSType] = [
        kAudioUnitType_Effect,
        kAudioUnitType_MusicEffect,
        kAudioUnitType_MusicDevice,
    ]
    for type in types {
        let desc = AudioComponentDescription(
            componentType: type,
            componentSubType: 0,
            componentManufacturer: 0,
            componentFlags: 0,
            componentFlagsMask: 0
        )
        for component in manager.components(matching: desc) {
            if component.name.caseInsensitiveCompare(name) == .orderedSame {
                return component.audioComponentDescription
            }
        }
    }
    return nil
}

func instantiate(_ desc: AudioComponentDescription) -> AVAudioUnit {
    let sem = DispatchSemaphore(value: 0)
    var result: AVAudioUnit?
    var failure: Error?
    AVAudioUnit.instantiate(with: desc, options: []) { unit, error in
        result = unit
        failure = error
        sem.signal()
    }
    sem.wait()
    guard let unit = result else {
        fail("Could not instantiate plugin: \(failure?.localizedDescription ?? "unknown error")")
    }
    return unit
}

func parameterSnapshot(_ au: AVAudioUnit) -> [[String: Any]] {
    let params = au.auAudioUnit.parameterTree?.allParameters ?? []
    return params.map { p in
        [
            "name": p.displayName,
            "address": Int(p.address),
            "min": Double(p.minValue),
            "max": Double(p.maxValue),
            "value": Double(p.value),
        ]
    }
}

func paramDisplayName(for key: String) -> String? {
    let names = [
        "reverb_wet": "Reverb Wet",
        "output_gain": "Output Gain",
        "noise": "Noise",
        "reverb_size": "Reverb Size",
        "input_pitch": "Input Pitch",
        "input_gain": "Input Gain",
        "pitch_shift": "Pitch Shift",
        "reverb_damp": "Reverb Damp",
        "harmonics": "Harmonics",
        "attack": "Attack",
        "decay": "Decay",
        "sustain": "Sustain",
        "release": "Release",
    ]
    return names[key]
}

func applyParams(_ settings: [String: Double], to au: AVAudioUnit) {
    guard let tree = au.auAudioUnit.parameterTree else { return }
    var byName: [String: AUParameter] = [:]
    for p in tree.allParameters { byName[p.displayName] = p }
    for (key, raw) in settings {
        // Generic instruments expose different parameter sets; ignore keys the
        // selected plugin doesn't have instead of failing the whole render.
        guard let display = paramDisplayName(for: key), let p = byName[display] else { continue }
        let clamped = min(Double(p.maxValue), max(Double(p.minValue), raw))
        p.setValue(AUValue(clamped), originator: nil)
    }
}

func applyModel(modelName: String?, modelTimestamp: String?, to au: AVAudioUnit) {
    var timestamp = modelTimestamp?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if timestamp.isEmpty {
        if let name = modelName, !name.isEmpty {
            guard let model = EMBEDDED_MODELS.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) else {
                fail("Unknown DDSP model: \(name)")
            }
            timestamp = model.timestamp
        } else {
            return
        }
    }
    let allowed = CharacterSet(charactersIn: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz:.-_")
    guard !timestamp.isEmpty, timestamp.unicodeScalars.allSatisfy({ allowed.contains($0) }) else {
        fail("Invalid DDSP model timestamp")
    }
    guard var state = au.auAudioUnit.fullState else {
        fail("DDSP plugin state is unavailable")
    }
    guard let rawNS = state["jucePluginState"] as? NSData else {
        fail("DDSP plugin state is unavailable")
    }
    // JUCE Audio Unit state = 9-byte header ("VC2!" + UInt32 xml length) + XML.
    let raw = rawNS as Data
    guard raw.count > 9 else { fail("DDSP plugin state is malformed") }
    let xml = String(decoding: raw.subdata(in: 9..<raw.count), as: UTF8.self)
    guard xml.contains("<PARAMETERS") else {
        fail("DDSP plugin state is missing parameters")
    }
    let replacement = "<modelTimestamp timestamp=\"\(timestamp)\""
    let updated: String
    if xml.range(of: "<modelTimestamp timestamp=\"[^\"]*\"", options: .regularExpression) != nil {
        updated = xml.replacingOccurrences(
            of: "<modelTimestamp timestamp=\"[^\"]*\"",
            with: replacement,
            options: .regularExpression
        )
    } else if let range = xml.range(of: "</Parent>") {
        var copy = xml
        copy.replaceSubrange(range, with: "\(replacement)/></Parent>")
        updated = copy
    } else {
        fail("DDSP plugin state has no model slot")
    }
    let newXml = Data(updated.utf8)
    var rebuilt = Data(capacity: 9 + newXml.count)
    rebuilt.append(raw.prefix(9))
    var length = UInt32(newXml.count).littleEndian
    withUnsafeBytes(of: &length) { rebuilt.replaceSubrange(4..<8, with: $0) }
    rebuilt.append(newXml)
    state["jucePluginState"] = rebuilt
    au.auAudioUnit.fullState = state
}

func makeTargetFormat() -> AVAudioFormat {
    guard let fmt = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: OUTPUT_SAMPLE_RATE,
        channels: TARGET_CHANNELS,
        interleaved: false
    ) else { fail("Could not create audio format") }
    return fmt
}

func loadInput(_ url: URL) -> AVAudioPCMBuffer {
    let file: AVAudioFile
    do { file = try AVAudioFile(forReading: url) } catch {
        fail("Could not open input WAV: \(error.localizedDescription)")
    }
    let sourceFormat = file.processingFormat
    guard file.length > 0, let capacity = AVAudioFrameCount(exactly: file.length) else {
        fail("Input WAV is empty")
    }
    guard let source = AVAudioPCMBuffer(pcmFormat: sourceFormat, frameCapacity: capacity) else {
        fail("Could not allocate input buffer")
    }
    do { try file.read(into: source) } catch {
        fail("Could not read input WAV: \(error.localizedDescription)")
    }

    let target = makeTargetFormat()
    // Step 1: normalize to float32 stereo at the source sample rate.
    let sourceStereoFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: sourceFormat.sampleRate,
        channels: TARGET_CHANNELS,
        interleaved: false
    )!
    var stereo: AVAudioPCMBuffer
    if sourceFormat.commonFormat == .pcmFormatFloat32 && !sourceFormat.isInterleaved && sourceFormat.channelCount == TARGET_CHANNELS {
        stereo = source
    } else if sourceFormat.sampleRate == sourceStereoFormat.sampleRate {
        if let converted = AVAudioPCMBuffer(pcmFormat: sourceStereoFormat, frameCapacity: source.frameLength) {
            converted.frameLength = source.frameLength
            if sourceFormat.channelCount == 1, let src = source.floatChannelData {
                let l = converted.floatChannelData![0]
                let r = converted.floatChannelData![1]
                for i in 0..<Int(source.frameLength) { l[i] = src[0][i]; r[i] = src[0][i] }
            } else if let conv = AVAudioConverter(from: sourceFormat, to: sourceStereoFormat) {
                var done = false
                var err: NSError?
                let status = conv.convert(to: converted, error: &err) { _, outStatus in
                    if done { outStatus.pointee = .endOfStream; return nil }
                    done = true
                    outStatus.pointee = .haveData
                    return source
                }
                if status == .error { fail("Could not convert input channels: \(err?.localizedDescription ?? "error")") }
            }
            stereo = converted
        } else {
            fail("Could not allocate stereo buffer")
        }
    } else {
        // Resample + channel conversion together through an intermediate stereo buffer.
        guard let intermediate = AVAudioPCMBuffer(pcmFormat: sourceStereoFormat, frameCapacity: source.frameLength) else {
            fail("Could not allocate intermediate buffer")
        }
        intermediate.frameLength = source.frameLength
        if sourceFormat.channelCount == 1, let src = source.floatChannelData {
            let l = intermediate.floatChannelData![0]
            let r = intermediate.floatChannelData![1]
            for i in 0..<Int(source.frameLength) { l[i] = src[0][i]; r[i] = src[0][i] }
        } else if let conv = AVAudioConverter(from: sourceFormat, to: sourceStereoFormat) {
            var done = false
            var err: NSError?
            let status = conv.convert(to: intermediate, error: &err) { _, outStatus in
                if done { outStatus.pointee = .endOfStream; return nil }
                done = true
                outStatus.pointee = .haveData
                return source
            }
            if status == .error { fail("Could not convert input channels: \(err?.localizedDescription ?? "error")") }
        }
        stereo = intermediate
    }

    if stereo.format.sampleRate == target.sampleRate && stereo.format.channelCount == TARGET_CHANNELS
        && stereo.format.commonFormat == .pcmFormatFloat32 && !stereo.format.isInterleaved {
        return stereo
    }

    // Step 2: resample to 44.1 kHz if needed.
    guard let converter = AVAudioConverter(from: stereo.format, to: target) else {
        fail("Could not resample input")
    }
    let ratio = target.sampleRate / stereo.format.sampleRate
    let outCapacity = AVAudioFrameCount(Double(stereo.frameLength) * ratio) + 4096
    guard let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: outCapacity) else {
        fail("Could not allocate resampled buffer")
    }
    var done = false
    var err: NSError?
    let status = converter.convert(to: out, error: &err) { _, outStatus in
        if done { outStatus.pointee = .endOfStream; return nil }
        done = true
        outStatus.pointee = .haveData
        return stereo
    }
    if status == .error { fail("Could not resample input: \(err?.localizedDescription ?? "error")") }
    return out
}

func writeWav16(samples: [Float], to url: URL) {
    let dataSize = samples.count * 2
    var data = Data(capacity: 44 + dataSize)
    func appendASCII(_ s: String) { data.append(Data(s.utf8)) }
    func appendU32(_ v: UInt32) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
    func appendU16(_ v: UInt16) { var le = v.littleEndian; withUnsafeBytes(of: &le) { data.append(contentsOf: $0) } }
    appendASCII("RIFF"); appendU32(UInt32(36 + dataSize)); appendASCII("WAVE")
    appendASCII("fmt "); appendU32(16); appendU16(1); appendU16(UInt16(TARGET_CHANNELS))
    appendU32(UInt32(OUTPUT_SAMPLE_RATE)); appendU32(UInt32(OUTPUT_SAMPLE_RATE) * 4); appendU16(4); appendU16(16)
    appendASCII("data"); appendU32(UInt32(dataSize))
    var pcm = [Int16](repeating: 0, count: samples.count)
    for i in 0..<samples.count {
        let s = min(1.0, max(-1.0, samples[i]))
        pcm[i] = Int16(s < 0 ? s * 32768.0 : s * 32767.0)
    }
    pcm.withUnsafeBufferPointer { buffer in
        data.append(UnsafeBufferPointer(start: UnsafeRawPointer(buffer.baseAddress!).assumingMemoryBound(to: UInt8.self), count: dataSize))
    }
    do { try data.write(to: url) } catch { fail("Could not write output WAV: \(error.localizedDescription)") }
}

func parseArgs(_ args: [String]) -> (flags: [String: String], sets: [String: Double], positional: [String]) {
    var flags: [String: String] = [:]
    var sets: [String: Double] = [:]
    var positional: [String] = []
    var i = 0
    while i < args.count {
        let arg = args[i]
        if arg == "--set" {
            guard i + 1 < args.count else { fail("--set requires key=value") }
            let pair = args[i + 1]
            let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
            guard parts.count == 2, let value = Double(parts[1]) else { fail("Invalid --set value: \(pair)") }
            sets[parts[0]] = value
            i += 2
        } else if arg.hasPrefix("--") {
            guard i + 1 < args.count else { fail("\(arg) requires a value") }
            flags[String(arg.dropFirst(2))] = args[i + 1]
            i += 2
        } else {
            positional.append(arg)
            i += 1
        }
    }
    return (flags, sets, positional)
}

func formatVersion(_ raw: Int) -> String {
    let v = UInt32(truncatingIfNeeded: raw)
    return "\((v >> 16) & 0xff).\((v >> 8) & 0xff).\(v & 0xff)"
}

func detectEngines() -> [[String: Any]] {
    let manager = AVAudioUnitComponentManager.shared()
    var engines: [[String: Any]] = []
    var seen = Set<String>()

    // DDSP plugins first: Effect (timbre transfer) and Synth (neural instrument).
    for name in ["DDSP Effect", "DDSP Synth"] {
        guard let desc = findPlugin(named: name) else { continue }
        let au = instantiate(desc)
        let kind = desc.componentType == kAudioUnitType_MusicDevice ? "instrument" : "effect"
        engines.append([
            "name": au.name,
            "manufacturer": au.manufacturerName,
            "version": formatVersion(au.version),
            "kind": kind,
            "ddsp": true,
        ])
        seen.insert(au.name.lowercased())
    }

    // Auto-detect every other third-party Audio Unit instrument on this Mac.
    let desc = AudioComponentDescription(
        componentType: kAudioUnitType_MusicDevice,
        componentSubType: 0,
        componentManufacturer: 0,
        componentFlags: 0,
        componentFlagsMask: 0
    )
    for component in manager.components(matching: desc) {
        if component.manufacturerName.caseInsensitiveCompare("Apple") == .orderedSame { continue }
        let key = component.name.lowercased()
        if seen.contains(key) { continue }
        seen.insert(key)
        engines.append([
            "name": component.name,
            "manufacturer": component.manufacturerName,
            "version": component.versionString,
            "kind": "instrument",
            "ddsp": component.name.lowercased().contains("ddsp"),
        ])
    }
    return engines
}

func commandList() {
    let desc = findPlugin(named: DEFAULT_PLUGIN)
    var pluginInfo: [String: Any] = [
        "name": DEFAULT_PLUGIN,
        "installed": desc != nil,
    ]
    if let desc = desc {
        let au = instantiate(desc)
        pluginInfo["manufacturer"] = au.manufacturerName
        pluginInfo["version"] = formatVersion(au.version)
        pluginInfo["parameters"] = parameterSnapshot(au)
    }
    let models = EMBEDDED_MODELS.map { ["name": $0.name, "timestamp": $0.timestamp, "source": "embedded"] }
    emitJSON([
        "ok": true,
        "platform": "macos",
        "plugin": pluginInfo,
        "models": models,
        "engines": detectEngines(),
    ])
}

func trimAndSummarize(raw: [Float], startFrame: Int, maxFrames: Int) -> (samples: [Float], frames: Int, peak: Float, rms: Double) {
    let totalFrames = raw.count / 2
    let start = min(max(0, startFrame), totalFrames)
    let end = min(totalFrames, start + maxFrames)
    let outFrames = max(0, end - start)
    var samples = [Float](repeating: 0, count: outFrames * 2)
    if outFrames > 0 {
        for i in 0..<(outFrames * 2) { samples[i] = raw[start * 2 + i] }
    }
    var peak: Float = 0
    var sumSquares: Double = 0
    for s in samples {
        let a = abs(s)
        if a > peak { peak = a }
        sumSquares += Double(s) * Double(s)
    }
    let rms = samples.isEmpty ? 0 : (sumSquares / Double(samples.count)).squareRoot()
    return (samples, outFrames, peak, rms)
}

func commandRenderEffect(_ parsed: (flags: [String: String], sets: [String: Double], positional: [String]),
                         desc: AudioComponentDescription,
                         pluginName: String,
                         outputPath: String) {
    guard let inputPath = parsed.flags["in"] else { fail("render requires --in <wav> for effects") }
    let modelName = parsed.flags["model"]
    let modelTimestamp = parsed.flags["model-timestamp"]
    let tail = max(0.0, min(8.0, Double(parsed.flags["tail"] ?? "1.5") ?? 1.5))

    let input = loadInput(URL(fileURLWithPath: inputPath))
    let duration = Double(input.frameLength) / OUTPUT_SAMPLE_RATE
    let format = makeTargetFormat()

    let au = instantiate(desc)
    applyModel(modelName: modelName, modelTimestamp: modelTimestamp, to: au)
    applyParams(parsed.sets, to: au)

    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.attach(au)
    engine.connect(player, to: au, format: format)
    engine.connect(au, to: engine.mainMixerNode, format: format)

    let lock = NSLock()
    var captured: [Float] = []
    engine.mainMixerNode.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
        guard let channels = buffer.floatChannelData else { return }
        let frames = Int(buffer.frameLength)
        lock.lock()
        captured.reserveCapacity(captured.count + frames * 2)
        for i in 0..<frames {
            captured.append(channels[0][i])
            captured.append(channels[1][i])
        }
        lock.unlock()
    }

    let startedAt = Date()
    do {
        try engine.start()
    } catch {
        engine.mainMixerNode.removeTap(onBus: 0)
        fail("Could not start audio engine: \(error.localizedDescription)")
    }

    let playbackDone = DispatchSemaphore(value: 0)
    player.scheduleBuffer(input, at: nil, options: []) { playbackDone.signal() }
    player.play()
    _ = playbackDone.wait(timeout: .now() + duration + 15.0)
    Thread.sleep(forTimeInterval: tail + 0.25)
    engine.stop()
    player.stop()
    engine.mainMixerNode.removeTap(onBus: 0)
    engine.detach(au)
    engine.detach(player)

    lock.lock()
    let raw = captured
    lock.unlock()

    // Trim the plugin's reported latency (64 ms) from the front and cap the
    // render to input + tail so the result is predictable.
    let latencyFrames = Int((0.064 * OUTPUT_SAMPLE_RATE).rounded())
    let maxFrames = Int((duration + tail + 0.35) * OUTPUT_SAMPLE_RATE)
    let out = trimAndSummarize(raw: raw, startFrame: latencyFrames, maxFrames: maxFrames)

    writeWav16(samples: out.samples, to: URL(fileURLWithPath: outputPath))

    emitJSON([
        "ok": true,
        "kind": "effect",
        "plugin": pluginName,
        "model": modelName ?? "Flute",
        "inputDuration": duration,
        "outputDuration": Double(out.frames) / OUTPUT_SAMPLE_RATE,
        "sampleRate": Int(OUTPUT_SAMPLE_RATE),
        "peak": Double(out.peak),
        "rms": out.rms,
        "silent": out.rms < 0.0001,
        "elapsed": Date().timeIntervalSince(startedAt),
    ])
}

func commandRenderInstrument(_ parsed: (flags: [String: String], sets: [String: Double], positional: [String]),
                             desc: AudioComponentDescription,
                             pluginName: String,
                             outputPath: String) {
    let duration = max(1.0, min(120.0, Double(parsed.flags["duration"] ?? "5") ?? 5.0))
    let tail = max(0.0, min(8.0, Double(parsed.flags["tail"] ?? "1.5") ?? 1.5))
    let rootNote = max(48, min(72, Int(parsed.flags["root"] ?? "64") ?? 64))
    let modelName = parsed.flags["model"]
    let modelTimestamp = parsed.flags["model-timestamp"]
    let isDDSP = pluginName.lowercased().contains("ddsp")
    let format = makeTargetFormat()

    let instrument = AVAudioUnitMIDIInstrument(audioComponentDescription: desc)
    if isDDSP {
        applyModel(modelName: modelName, modelTimestamp: modelTimestamp, to: instrument)
    }
    applyParams(parsed.sets, to: instrument)

    let engine = AVAudioEngine()
    engine.attach(instrument)
    engine.connect(instrument, to: engine.mainMixerNode, format: format)

    let lock = NSLock()
    var captured: [Float] = []
    engine.mainMixerNode.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
        guard let channels = buffer.floatChannelData else { return }
        let frames = Int(buffer.frameLength)
        lock.lock()
        captured.reserveCapacity(captured.count + frames * 2)
        for i in 0..<frames {
            captured.append(channels[0][i])
            captured.append(channels[1][i])
        }
        lock.unlock()
    }

    let startedAt = Date()
    do {
        try engine.start()
    } catch {
        engine.mainMixerNode.removeTap(onBus: 0)
        fail("Could not start audio engine: \(error.localizedDescription)")
    }
    let latencySeconds = max(0.0, min(0.5, Double(instrument.auAudioUnit.latency)))

    // Slow pentatonic motif centred on E4 — sits inside DDSP model pitch ranges
    // and gives generic synths something musical to play.
    let offsets = [0, 3, 5, 7, 10, 12, 15, 14, 12, 10, 7, 5, 3, 0, 3, 7, 10, 12, 15, 17, 15, 12, 10, 7, 5, 3, 0, -2, 0, 3]
    let noteCount = max(1, Int(duration / 1.25))
    let stepDur = duration / Double(noteCount)
    let noteDur = stepDur * 0.82
    let gapDur = stepDur - noteDur
    for i in 0..<noteCount {
        let key = UInt8(max(24, min(108, rootNote + offsets[i % offsets.count])))
        instrument.startNote(key, withVelocity: 92, onChannel: 0)
        Thread.sleep(forTimeInterval: noteDur)
        instrument.stopNote(key, onChannel: 0)
        if gapDur > 0.01 { Thread.sleep(forTimeInterval: gapDur) }
    }
    Thread.sleep(forTimeInterval: tail + 0.25)
    engine.stop()
    engine.mainMixerNode.removeTap(onBus: 0)
    engine.detach(instrument)

    lock.lock()
    let raw = captured
    lock.unlock()

    let latencyFrames = Int((latencySeconds * OUTPUT_SAMPLE_RATE).rounded())
    let maxFrames = Int((duration + tail + 0.35) * OUTPUT_SAMPLE_RATE)
    let out = trimAndSummarize(raw: raw, startFrame: latencyFrames, maxFrames: maxFrames)

    writeWav16(samples: out.samples, to: URL(fileURLWithPath: outputPath))

    var result: [String: Any] = [
        "ok": true,
        "kind": "instrument",
        "plugin": pluginName,
        "inputDuration": 0,
        "outputDuration": Double(out.frames) / OUTPUT_SAMPLE_RATE,
        "sampleRate": Int(OUTPUT_SAMPLE_RATE),
        "peak": Double(out.peak),
        "rms": out.rms,
        "silent": out.rms < 0.0001,
        "elapsed": Date().timeIntervalSince(startedAt),
        "notes": noteCount,
    ]
    if let modelName = modelName, !modelName.isEmpty {
        result["model"] = modelName
    } else if isDDSP {
        result["model"] = "Flute"
    }
    emitJSON(result)
}

func commandRender(_ args: [String]) {
    let parsed = parseArgs(args)
    guard let outputPath = parsed.flags["out"] else {
        fail("render requires --out <wav>")
    }
    let pluginName = parsed.flags["plugin"] ?? DEFAULT_PLUGIN
    guard let desc = findPlugin(named: pluginName) else {
        fail("Plugin not installed: \(pluginName)")
    }
    if desc.componentType == kAudioUnitType_MusicDevice {
        commandRenderInstrument(parsed, desc: desc, pluginName: pluginName, outputPath: outputPath)
    } else {
        commandRenderEffect(parsed, desc: desc, pluginName: pluginName, outputPath: outputPath)
    }
}

let args = Array(CommandLine.arguments.dropFirst())
guard let command = args.first else {
    fail("Usage: ddsp-host list | ddsp-host render --out <wav> (--in <wav> | --plugin <instrument> --duration <s>) [--model <name>] [--set key=value]", code: 2)
}
switch command {
case "list":
    commandList()
case "render":
    commandRender(Array(args.dropFirst()))
default:
    fail("Unknown command: \(command)", code: 2)
}
