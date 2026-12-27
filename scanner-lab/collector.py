"""Which printing: the collector line ("128/207 · EN · 13", "18/PD1 · EN · 13", "22/37 · EN · Q3") read by any OCR, weighed
only against the printings the art allows. Answers one id, or None: never the most likely one."""
import re

FIX = str.maketrans("OQDILSZBG", "000115286")       # letters an OCR takes for digits, and back: compared after the same change
norm = lambda t: t.upper().translate(FIX)


def printed(cid, card=None):
    """(number, what follows the slash, set) as printed. Suffix 'N' stands for the /20x total of a main set; None: not known."""
    m = re.fullmatch(r"LOR(\d+)-(\d+[a-e]?)", cid)
    if m: return m[2], "N", m[1]
    m = re.fullmatch(r"DLPC1-(\d+)-([A-Z0-9]+)", cid)
    if m: return m[1], m[2], None
    m = re.fullmatch(r"DLPC2-(\d+)", cid)
    if m: return m[1], "P2", None
    m = re.fullmatch(r"(Q\d)-(\d+)", cid)
    if m: return m[2], None, m[1]
    m = re.fullmatch(r"D23C?-(\d+)", cid)
    if m: return m[1], "D23", None
    m = re.fullmatch(r"D100-(\d+)", cid)
    return (m[1], "P1", None) if m else None


def parse(text):
    """Readings of the form number / suffix [ · language · set]. An OCR may lose the slash; that is accepted only before a promo's
    suffix ("22P2"): missing it once logged a promo as the ordinary card with the same art."""
    out = []
    for m in re.finditer(r"(?<![0-9A-Z])([0-9OQDILSZB]{1,3}[a-eA-E]?)(?:\s*[/|]\s*|(?=(?:PD?\d|CC?\d|D23|DIS|RPH)\b))([A-Z0-9]{2,4})\b(?:[^A-Z0-9]{0,6}[A-Z]{2}[^A-Z0-9]{0,6}(Q?[0-9OQILSZB]{1,2})\b)?", text.upper()):
        out.append((m[1], m[2], m[3]))
    return out


def fits(read, want):
    n, suf, st = read; wn, ws, wt = want
    if norm(n).lstrip("0") != norm(wn).lstrip("0"): return False
    s = norm(suf); total = re.fullmatch(r"20\d", s)
    if ws == "N" and not total: return False
    if ws not in ("N", None) and (total or s != norm(ws)): return False
    if ws is None and total: return False
    return not (st and wt and norm(st) != norm(wt))


def twins(group):
    """Two printings with the same set and number (LOR12-184 and 184s, LOR3-89 and 89-OS): neither the number nor the picture
    is allowed to choose between them."""
    b = [m.group(1) for i in group if (m := re.match(r"((?:LOR\d+|DLPC\d|Q\d|D\w+)-\d+)", i)) and not i.startswith("DLPC1")] + [re.sub(r"b$", "", i) for i in group if i.startswith("DLPC1")]
    return len(b) != len(set(b)) and not all(re.fullmatch(r"LOR\d+-\d+[a-e]", i) for i in group)


def contradicts(texts, cid):
    """The same complete line (number / suffix · language · set) read twice, and it is not this card's: a printing the index
    does not have yet."""
    w = printed(cid); r = [x for t in texts for x in parse(t) if x[2] and re.fullmatch(r"20\d|[A-Z][A-Z0-9]{1,2}", x[1]) and re.fullmatch(r"Q?\d{1,2}", x[2])]
    return bool(w) and any(r.count(x) > 1 and not fits(x, w) for x in r) and not any(fits(x, w) for x in r)


def decide(texts, group):
    """texts: every reading of the line. A reading votes only when it fits exactly one printing of the group, and all votes agree."""
    want = {i: printed(i) for i in group}; votes = set(); full = False
    for t in texts:
        for r in parse(t):
            ok = [i for i, w in want.items() if w and fits(r, w)]
            if len(ok) == 1: votes.add(ok[0])
            elif not ok and r[2]: full = True      # a complete reading of a printing that is not in the group
    unknown = [i for i, w in want.items() if w is None]
    return votes.pop() if len(votes) == 1 and not unknown and not full else None
