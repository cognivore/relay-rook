import CryptoKit
import Foundation

enum DocumentKind: String { case pgn, rook, csv }
struct ExportRequest {
    let id: Int
    let kind: DocumentKind
    let text: String
    var basename: String { "RookScore-\(id).\(kind.rawValue)" }
}
enum Instruction {
    case hello, scan, stop, tested
    case connect(Int)
    case save(ExportRequest)
}

struct Envelope {
    let run: Int
    let action: Instruction

    private static func number(_ value: Any?, max: Int = 2_147_483_647) -> Int? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
              let i = n as? Int, i >= 0, i <= max else { return nil }
        return i
    }

    static func read(_ raw: String) -> Self? {
        guard raw.utf8.count <= 3 * RookWire.limit + 512,
              let obj = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              obj["v"] as? String == RookWire.protocolID, let run = number(obj["run"]),
              let op = obj["op"] as? String else { return nil }
        switch (op, obj.count) {
        case ("hello", 3) where run == 0: return Self(run: run, action: .hello)
        case ("scan", 3): return Self(run: run, action: .scan)
        case ("stop", 3): return Self(run: run, action: .stop)
        case ("tested", 3) where run == 0: return Self(run: run, action: .tested)
        case ("connect", 4):
            guard let slot = number(obj["slot"], max: 31) else { return nil }
            return Self(run: run, action: .connect(slot))
        case ("save", 6):
            guard let ext = obj["ext"] as? String, let kind = DocumentKind(rawValue: ext),
                  let ref = number(obj["reference"]), let text = obj["contents"] as? String,
                  !text.isEmpty, text.utf8.count <= RookWire.limit else { return nil }
            return Self(run: run, action: .save(ExportRequest(id: ref, kind: kind, text: text)))
        default: return nil
        }
    }

    static func test() -> Bool {
        let stem = #"{"v":"rook/1","run":1,"op":"connect","slot":"#
        guard case .connect(31) = read(stem + "31}")?.action else { return false }
        return ["true", "-1", "32", "null", "1.5", #""2""#, #"2,"target":"other""#].allSatisfy {
            read(stem + $0 + "}") == nil
        } && read(#"{"v":"rook/2","run":1,"op":"scan"}"#) == nil
            && read(#"{"v":"rook/1","run":0,"op":"save","reference":1,"ext":"txt","contents":"no"}"#) == nil
    }
}

enum Assets {
    static func verify(_ folder: URL, expected: String = RookWire.digest) throws -> Bool {
        var hash = SHA256()
        for file in ["index.html", "theme.css", "rook.svg", "rook.js"] {
            let data = try Data(contentsOf: folder.appendingPathComponent(file))
            let limit = file == "rook.js" ? 4_194_304 : 2_097_152
            guard !data.isEmpty && data.count <= limit else { return false }
            hash.update(data: data)
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined() == expected
    }
}
