// Speech to text on this Mac, with the recogniser built into macOS 26 and later. Nothing is sent anywhere.
// app.py compiles this once and runs it for each thing you say:
//   voice list                 languages, and which are ready
//   voice text <file> <lang>   prints what was said
//   voice install <lang>       asks macOS to download a language (from Apple)
import AVFoundation
import Foundation
import Speech

func out(_ value: [String: Any]) -> Never {
    print(String(decoding: (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{}".utf8), as: UTF8.self))
    exit(0)
}

@available(macOS 26.0, *)
func run(_ args: [String]) async throws {
    guard SpeechTranscriber.isAvailable else { out(["error": "This Mac can't turn speech into text."]) }
    if args.first == "list" {
        let ready = Set(await SpeechTranscriber.installedLocales.map { $0.identifier })
        let all = await SpeechTranscriber.supportedLocales.map { l in
            ["id": l.identifier, "name": Locale.current.localizedString(forIdentifier: l.identifier) ?? l.identifier, "ready": ready.contains(l.identifier)] as [String: Any]
        }
        out(["languages": all])
    }
    guard args.count >= 2, let lang = args.last, let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: lang)) else { out(["error": "That language isn't supported."]) }
    let transcriber = SpeechTranscriber(locale: locale, preset: .transcription)
    if args[0] == "install" {
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) { try await request.downloadAndInstall() }
        out(["ok": true])
    }
    guard await SpeechTranscriber.installedLocales.contains(where: { $0.identifier == locale.identifier }) else { out(["error": "That language isn't downloaded yet."]) }
    let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[1]))
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    async let words = transcriber.results.reduce(into: "") { $0 += String($1.text.characters) }
    if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
    out(["text": try await words.trimmingCharacters(in: .whitespacesAndNewlines)])
}

@main struct Voice {
    static func main() async {
        guard #available(macOS 26.0, *) else { out(["error": "Voice needs macOS 26 or later."]) }
        do { try await run(Array(CommandLine.arguments.dropFirst())) } catch { out(["error": error.localizedDescription]) }
    }
}
