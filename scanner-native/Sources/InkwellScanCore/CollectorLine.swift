import Foundation

/// Which printing: the collector line, weighed only against the printings the art allows. One id or nil, never "the most
/// likely one". Same rules as scanner-lab/collector.py; both run Fixtures/collector.json.
public enum CollectorLine {
    static func norm(_ t: String) -> String {
        let f: [Character: Character] = ["O": "0", "Q": "0", "D": "0", "I": "1", "L": "1", "S": "5", "Z": "2", "B": "8", "G": "6"]
        return String(t.uppercased().map { f[$0] ?? $0 })
    }
    static func groups(_ re: NSRegularExpression, _ s: String, whole: Bool = false) -> [[String?]] {
        let r = NSRange(s.startIndex..., in: s)
        return re.matches(in: s, range: r).filter { !whole || $0.range == r }.map { m in (0..<m.numberOfRanges).map { Range(m.range(at: $0), in: s).map { String(s[$0]) } } }
    }
    static func rx(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p) }
    static let main = rx(#"LOR(\d+)-(\d+[a-e]?)"#), promo = rx(#"DLPC1-(\d+)-([A-Z0-9]+)"#), promo2 = rx(#"DLPC2-(\d+)"#), quest = rx(#"(Q\d)-(\d+)"#), d23 = rx(#"D23C?-(\d+)"#), d100 = rx(#"D100-(\d+)"#), total = rx(#"20\d"#)
    static let line = rx(#"(?<![0-9A-Z])([0-9OQDILSZB]{1,3}[a-eA-E]?)\s*[/|]\s*([A-Z0-9]{2,4})\b(?:[^A-Z0-9]{0,6}[A-Z]{2}[^A-Z0-9]{0,6}(Q?[0-9OQILSZB]{1,2})\b)?"#)

    struct Printed { let number: String, suffix: String?, set: String? }   // suffix "N": the /20x total of a main set
    static func printed(_ id: String) -> Printed? {
        if let m = groups(main, id, whole: true).first { return Printed(number: m[2]!, suffix: "N", set: m[1]) }
        if let m = groups(promo, id, whole: true).first { return Printed(number: m[1]!, suffix: m[2], set: nil) }
        if let m = groups(promo2, id, whole: true).first { return Printed(number: m[1]!, suffix: "P2", set: nil) }
        if let m = groups(quest, id, whole: true).first { return Printed(number: m[2]!, suffix: nil, set: m[1]) }
        if let m = groups(d23, id, whole: true).first { return Printed(number: m[1]!, suffix: "D23", set: nil) }
        if let m = groups(d100, id, whole: true).first { return Printed(number: m[1]!, suffix: "P1", set: nil) }
        return nil
    }
    static func fits(_ r: (n: String, suf: String, set: String?), _ w: Printed) -> Bool {
        func strip(_ s: String) -> String { String(norm(s).drop { $0 == "0" }) }
        guard strip(r.n) == strip(w.number) else { return false }
        let s = norm(r.suf), isTotal = !groups(total, s, whole: true).isEmpty
        switch w.suffix { case "N": if !isTotal { return false }
        case let x?: if isTotal || s != norm(x) { return false }
        case nil: if isTotal { return false } }
        if let a = r.set, let b = w.set, norm(a) != norm(b) { return false }
        return true
    }
    public static func decide(_ texts: [String], among ids: [String]) -> String? {
        let want = ids.map { ($0, printed($0)) }; if want.contains(where: { $0.1 == nil }) { return nil }
        var votes = Set<String>()
        for t in texts { for m in groups(line, t.uppercased()) {
            let r = (n: m[1]!, suf: m[2]!, set: m[3]), ok = want.filter { fits(r, $0.1!) }
            if ok.count == 1 { votes.insert(ok[0].0) } else if ok.isEmpty, r.set != nil { return nil }
        } }
        return votes.count == 1 ? votes.first : nil
    }
}
