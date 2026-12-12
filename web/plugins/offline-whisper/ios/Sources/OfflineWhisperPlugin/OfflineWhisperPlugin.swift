import AVFoundation
import Capacitor
import CryptoKit
import Foundation
import UIKit
import whisper

/// On-device Whisper. Deliberately thin: download the model, decode audio, detect the language, decode tokens.
/// Language choice, Tanglish, script fixes and word grouping live in web/src/lib/offlineAsr.ts (shared with Android).
/// JS calls load() -> detect()? -> run() for one clip at a time (it queues them); all whisper work is on one serial queue.
@objc(OfflineWhisperPlugin)
public class OfflineWhisperPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionDownloadDelegate {
    public let identifier = "OfflineWhisperPlugin"
    public let jsName = "OfflineWhisper"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "load", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "detect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "run", returnType: CAPPluginReturnPromise),
    ]

    // Whisper small, 5-bit: the server's model, 190 MB. Pinned by hash: it is parsed by C code.
    static let modelURL = URL(string: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin")!
    static let modelSHA256 = "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"
    static let modelBytes: Int64 = 190_085_487

    private let queue = DispatchQueue(label: "offline-whisper")
    private var ctx: OpaquePointer?
    private var samples: [Float] = []
    private var downloadCall: CAPPluginCall?
    private lazy var session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
    private let threads = Int32(max(1, min(4, ProcessInfo.processInfo.activeProcessorCount - 2)))

    private var modelPath: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("whisper")
        return dir.appendingPathComponent("ggml-small-q5_1.bin")
    }

    override public func load() {
        // ~500 MB while loaded: give it back when iOS asks, it reloads on the next clip.
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { [weak self] _ in
            self?.queue.async { self?.freeModel() }
        }
    }

    deinit { if let ctx { whisper_free(ctx) } }

    // MARK: model file

    @objc func status(_ call: CAPPluginCall) {
        let state = downloadCall != nil ? "downloading" : FileManager.default.fileExists(atPath: modelPath.path) ? "ready" : "missing"
        call.resolve(["state": state])
    }

    @objc func download(_ call: CAPPluginCall) {
        if FileManager.default.fileExists(atPath: modelPath.path) { return call.resolve() }
        if downloadCall != nil { return call.reject("A download is already running") }
        downloadCall = call
        session.downloadTask(with: Self.modelURL).resume()
    }

    @objc func remove(_ call: CAPPluginCall) {
        queue.async {
            self.freeModel()
            try? FileManager.default.removeItem(at: self.modelPath)
            call.resolve()
        }
    }

    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData _: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : Self.modelBytes
        notifyListeners("progress", data: ["fraction": Double(totalBytesWritten) / Double(total)])
    }

    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        // The temp file is deleted when this returns: verify and move it now.
        do {
            guard try sha256(of: location) == Self.modelSHA256 else { throw err("The downloaded model is damaged. Please try again.") }
            let dest = modelPath
            try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? FileManager.default.removeItem(at: dest)
            try FileManager.default.moveItem(at: location, to: dest)
            var url = dest
            var values = URLResourceValues()
            values.isExcludedFromBackup = true // re-downloadable, keep it out of iCloud backups
            try url.setResourceValues(values)
            finishDownload(nil)
        } catch {
            finishDownload(error)
        }
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error { finishDownload(error) }
    }

    private func finishDownload(_ error: Error?) {
        guard let call = downloadCall else { return }
        downloadCall = nil
        if let error { call.reject(error.localizedDescription) } else { call.resolve() }
    }

    private func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 4 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    // MARK: transcription

    /// Decodes one clip (the recorder's MP4/AAC, or WAV) to 16 kHz mono and keeps it for detect()/run().
    @objc func load(_ call: CAPPluginCall) {
        guard let b64 = call.getString("audio"), let data = Data(base64Encoded: b64) else { return call.reject("audio must be base64") }
        queue.async {
            do {
                self.samples = try self.decode(data)
                let peak = self.samples.reduce(Float(0)) { max($0, abs($1)) }
                call.resolve(["seconds": Double(self.samples.count) / 16000, "peak": Double(peak)])
            } catch {
                call.reject(error.localizedDescription, "AUDIO")
            }
        }
    }

    /// Probability of every language Whisper knows, for the loaded clip.
    @objc func detect(_ call: CAPPluginCall) {
        queue.async {
            do {
                let ctx = try self.model()
                // Detection reads only the first 30 s window, so only that much is turned into a spectrogram (run() makes its own).
                let n = min(self.samples.count, 30 * 16000)
                guard whisper_pcm_to_mel(ctx, self.samples, Int32(n), self.threads) == 0 else { throw self.err("Could not read the audio") }
                var probs = [Float](repeating: 0, count: Int(whisper_lang_max_id()) + 1)
                guard whisper_lang_auto_detect(ctx, 0, self.threads, &probs) >= 0 else { throw self.err("Language detection failed") }
                var out: [String: Double] = [:]
                for (id, p) in probs.enumerated() where p > 0.001 { out[String(cString: whisper_lang_str(Int32(id)))] = Double(p) }
                call.resolve(["probs": out])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    /// Decodes the loaded clip in `language`. Returns each segment's no-speech probability and its tokens as raw
    /// UTF-8 bytes (base64): an Indian-script letter is often split across tokens, so JS joins bytes before decoding.
    @objc func run(_ call: CAPPluginCall) {
        guard let language = call.getString("language") else { return call.reject("language is required") }
        let prompt = call.getString("prompt")
        queue.async {
            do {
                let ctx = try self.model()
                // Matches the server: beam 5, no carried-over context, one temperature fallback (0 -> 0.4).
                var params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH)
                params.beam_search.beam_size = 5
                params.n_threads = self.threads
                params.no_context = true
                params.temperature_inc = 0.4
                params.suppress_nst = true
                params.print_progress = false
                params.print_realtime = false
                params.print_timestamps = false
                params.print_special = false
                let rc: Int32 = language.withCString { lang in
                    params.language = lang
                    params.detect_language = false
                    return self.withOptionalCString(prompt) { p in
                        params.initial_prompt = p
                        return whisper_full(ctx, params, self.samples, Int32(self.samples.count))
                    }
                }
                guard rc == 0 else { throw self.err("Transcription failed") }
                let eot = whisper_token_eot(ctx)
                var segments: [[String: Any]] = []
                for s in 0..<whisper_full_n_segments(ctx) {
                    var tokens: [[String: Any]] = []
                    for t in 0..<whisper_full_n_tokens(ctx, s) {
                        let d = whisper_full_get_token_data(ctx, s, t)
                        if d.id >= eot { continue } // special tokens: timestamps, <|endoftext|>, language tags
                        guard let c = whisper_full_get_token_text(ctx, s, t) else { continue }
                        let bytes = Data(bytes: c, count: strlen(c))
                        tokens.append(["b": bytes.base64EncodedString(), "p": Double(d.p), "lp": Double(d.plog)])
                    }
                    segments.append(["noSpeech": Double(whisper_full_get_segment_no_speech_prob(ctx, s)), "tokens": tokens])
                }
                self.samples = [] // up to ~15 MB for a 4-minute clip: not kept until the next one
                call.resolve(["segments": segments])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    // MARK: helpers (all on `queue`)

    private func model() throws -> OpaquePointer {
        if let ctx { return ctx }
        guard FileManager.default.fileExists(atPath: modelPath.path) else { throw err("The offline speech model isn't downloaded") }
        var cparams = whisper_context_default_params()
        #if targetEnvironment(simulator)
        cparams.use_gpu = false // the simulator's Metal is unreliable for this
        #endif
        guard let c = whisper_init_from_file_with_params(modelPath.path, cparams) else { throw err("Could not load the offline speech model") }
        ctx = c
        return c
    }

    private func freeModel() {
        if let ctx { whisper_free(ctx) }
        ctx = nil
    }

    private func withOptionalCString<R>(_ s: String?, _ body: (UnsafePointer<CChar>?) -> R) -> R {
        guard let s else { return body(nil) }
        return s.withCString { body($0) }
    }

    private func decode(_ data: Data) throws -> [Float] {
        let ext = data.starts(with: Array("RIFF".utf8)) ? "wav" : "mp4"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).\(ext)")
        try data.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let asset = AVURLAsset(url: url)
        guard let track = asset.tracks(withMediaType: .audio).first else { throw err("The recording has no audio") }
        let reader = try AVAssetReader(asset: asset)
        // AVFoundation resamples to what Whisper takes: 16 kHz mono float32.
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
        ])
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? err("Could not read the recording") }
        var out: [Float] = []
        out.reserveCapacity(Int(CMTimeGetSeconds(asset.duration) * 16000) + 16000) // one allocation, not one per chunk
        while let buffer = output.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
            let length = CMBlockBufferGetDataLength(block)
            var chunk = [Float](repeating: 0, count: length / MemoryLayout<Float>.size)
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: &chunk)
            out += chunk
        }
        if reader.status == .failed { throw reader.error ?? err("Could not read the recording") }
        return out
    }

    private func err(_ message: String) -> NSError {
        NSError(domain: "OfflineWhisper", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
