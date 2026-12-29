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
    static let line = rx(#"(?<![0-9A-Z])([0-9OQDILSZB]{1,3}[a-eA-E]?)(?:\s*[/|]\s*|(?=(?:PD?\d|CC?\d|D23|DIS|RPH)\b))([A-Z0-9]{2,4})\b(?:[^A-Z0-9]{0,6}[A-Z]{2}[^A-Z0-9]{0,6}(Q?[0-9OQILSZB]{1,2})\b)?"#)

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
    static let stem = rx(#"^((?:LOR\d+|DLPC\d|Q\d|D\w+)-\d+)"#), lettered = rx(#"LOR\d+-\d+[a-e]"#), plain = rx(#"20\d|[A-Z][A-Z0-9]{1,2}"#), setNo = rx(#"Q?\d{1,2}"#)
    /// Two printings with the same set and number (LOR12-184 and 184s, LOR3-89 and 89-OS): neither the number nor the picture
    /// is allowed to choose between them.
    public static func twins(_ ids: [String]) -> Bool {
        let b = ids.compactMap { id -> String? in id.hasPrefix("DLPC1") ? (id.hasSuffix("b") ? String(id.dropLast()) : id) : groups(stem, id).first?[1] }
        return b.count != Set(b).count && !ids.allSatisfy { !groups(lettered, $0, whole: true).isEmpty }
    }
    /// The same complete line read twice, and it is not this card's: a printing the index does not have yet.
    public static func contradicts(_ texts: [String], _ id: String) -> Bool {
        guard let w = printed(id) else { return false }
        let r = texts.flatMap { groups(line, $0.uppercased()) }.filter { m in m[3].map { !groups(setNo, $0, whole: true).isEmpty } == true && !groups(plain, m[2]!, whole: true).isEmpty }
        if r.contains(where: { fits((n: $0[1]!, suf: $0[2]!, set: $0[3]), w) }) { return false }
        var seen = Set<[String?]>(); return r.contains { !seen.insert(Array($0[1...])).inserted }
    }
    static let tongue = rx(#"(?<![0-9A-Z])([0-9OQDILSZB]{1,3}[a-eA-E]?)\s*[/|]?\s*(20\d|[A-Z][A-Z0-9]{1,2})[^A-Z0-9]{1,6}(EN|FR|DE|IT|JA|JP|ZH|CN)(?![A-Z])"#)
    /// The language printed after the card's own number ("11/204 • EN • 11"). It costs nothing: that line is read anyway.
    /// Two answers, or a line with another number, give nil: the person's usual language stays.
    public static func language(_ texts: [String], among ids: [String]) -> String? {
        let want = ids.compactMap(printed); var out = Set<String>()
        for t in texts { for m in groups(tongue, t.uppercased()) where want.contains(where: { fits((n: m[1]!, suf: m[2]!, set: nil), $0) }) { let l = m[3]!; out.insert(l == "JP" ? "ja" : l == "CN" ? "zh" : l.lowercased()) } }
        return out.count == 1 ? out.first : nil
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
