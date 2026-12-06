"""The RMP gate's rule, as pure functions (no I/O): is this RateMyProfessors page this USC professor's?

The user's rule (2026-12-05, revised after the Phase 2 sample; claude/RMP_FIX_HANDOFF.md §3.1). A page is
accepted for a USC name only when all three hold; otherwise the name gets no rating:

1. School: the page's own school (RMP's `school.id`) is USC on RMP: the main page or one of its 7 sub-schools.
2. Name: the surname matches (a compound or hyphenated surname's full form or either part; a generational
   suffix like Jr or III ignored), and either the first names agree ("full": equal, a middle name or a name in
   parentheses that the other side lists, or a first-name initial: "D. Sokol" ~ "Daniel Sokol") or only their
   first initials match ("initial": "Mike Chen" ~ "Michael Chen"). No nickname list.
3. Evidence, from the reviews, against the courses this name teaches or taught in any semester the DB holds:
   - exact:   the same course ("PHIL317" = "PHIL 317");
   - split:   the same subject and number, letters aside: a course split into parts ("MUCO233" ~ "MUCO 233A",
              "PHYS135B" ~ "PHYS 135A", and the other way round);
   - number:  no subject written, the same number ("324" ~ "LAW 324"; "135A" ~ "PHYS 135B");
   - subject: only the subject matches ("EE479" for someone teaching EE 631). This confirms the page for the
              overall rating only.
   Exact, split and number evidence also give each matched course its own rating, from the reviews that
   matched it. A cross-listed USC course ("ACAD 203 (AME 201)") matches under either code. A subject written
   the way USC doesn't counts as the USC subject it stands for, among those this name teaches (the user,
   2026-12-05): USC's rename (ITP -> TAC, same numbers), a prefix either way (CS -> CSCI, PSYCH -> PSYC), or the
   same letters reordered (BAUD -> BUAD); never when two subjects fit.

No reviews, or no evidence: no rating. RMP's department text is never evidence. Safeguards the user decides
on are in `Rules`. When several pages pass, the strongest evidence wins, then the closer name, then the most
ratings; two different people tied at the top is ambiguous, so no rating.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import NamedTuple

MAIN_SCHOOL_ID = "U2Nob29sLTEzODE="
USC_SCHOOLS = {  # RMP school id -> name. Moved from rate_my_prof/src/rmp.ts (same order).
    MAIN_SCHOOL_ID: "University of Southern California",
    "U2Nob29sLTU5OTk=": "USC School of Dentistry",
    "U2Nob29sLTExOTI1": "USC School of Medicine",
    "U2Nob29sLTEzMTAz": "USC School of Law",
    "U2Nob29sLTU1MDc=": "USC School of Pharmacy",
    "U2Nob29sLTE1NTMz": "USC School of Policy",
    "U2Nob29sLTE3NTgx": "USC Marshall School of Business",
    "U2Nob29sLTE2ODky": "USC Annenberg School of Communication",
}
SUB_SCHOOL_IDS = [school_id for school_id in USC_SCHOOLS if school_id != MAIN_SCHOOL_ID]
MAX_HITS = 10  # only RMP's top 10 results are read (the user, 2026-12-05)
SUFFIXES = frozenset({"jr", "sr", "ii", "iii", "iv"})
SUBJECT_RENAMES = {"ITP": "TAC"}  # USC renamed ITP (Information Technology Program) to TAC and kept the numbers

CONFIRMED, REJECTED, NOT_FOUND = "confirmed", "rejected", "not_found"
# Why a name got no rating.
NO_REVIEWS, NO_COURSE = "no_reviews", "no_course"   # the name matches, but no proof
WEAK = "weak"                                         # evidence a safeguard (Rules) doesn't accept
AMBIGUOUS = "ambiguous"                               # two different people pass equally
NOT_USC, NAME_DIFFERS = "school_not_usc", "name_differs"
NO_PROOF = (NO_REVIEWS, NO_COURSE)

FULL, INITIAL = "full", "initial"                     # how well the names match
EXACT, SPLIT, NUMBER, SUBJECT = "exact", "split", "number", "subject"   # evidence, strongest first
COURSE_LEVELS = (EXACT, SPLIT, NUMBER)                # these also give a course its own rating
_RANK = {EXACT: 4, SPLIT: 3, NUMBER: 2, SUBJECT: 1, FULL: 2, INITIAL: 1}


@dataclass(frozen=True)
class Rules:
    """Safeguards on top of the user's rule (agent proposals, 2026-12-05; each is the user's call).

    initial_needs_unique: an "initial" name match (Mike ~ Michael) counts only if no other USC name in our data
        shares that first initial and surname. USC lists different people that way in one subject: Feifei and
        Feng Qian (both EE), Shrikanth and Sridhar Narayanan (both EE).
    subject_needs_full_name: subject-only evidence (overall rating only) needs first names that agree, not just
        an initial: the weakest name with the weakest evidence.
    number_needs_consistent_subjects: a review written as a bare number ("308") counts only if the page's other
        reviews either name no subject or include a subject this name teaches.
    All three kept by the user (2026-12-05). subject_abbreviations is the user's rule (2026-12-05), switchable
    only for comparisons.
    """
    initial_needs_unique: bool = True
    subject_needs_full_name: bool = True
    number_needs_consistent_subjects: bool = True
    subject_abbreviations: bool = True


DEFAULT_RULES = Rules()
AS_WRITTEN = Rules(False, False, False)  # the user's rule with none of the safeguards


# ─── names ───────────────────────────────────────────────────────────────────

def fold(text: str | None) -> str:
    """Lowercase ASCII letters and digits only: accents, punctuation, hyphens and spaces dropped."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    plain = "".join(c for c in decomposed if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9]", "", plain)


def is_initials(token: str) -> bool:
    """'D.', 'J', 'T.J.', 'A.T.': one letter, or single letters separated by dots. 'TJ' and 'St.' are names."""
    parts = [p for p in token.split(".") if p]
    if not parts or not all(len(p) == 1 and p.isalpha() for p in parts):
        return False
    return len(parts) == 1 or "." in token


class Given(NamedTuple):
    key: str        # folded, e.g. 'martin', 'tj'
    initial: bool   # an initial or a run of initials ('D.', 'T.J.')
    first: bool     # a first name (the first word, or a name in parentheses): the only kind an initial stands for


def _split_parens(text: str) -> tuple[str, list[str]]:
    """'Eunjin (Anna) Kim' -> ('Eunjin  Kim', ['Anna'])."""
    inside = [w for group in re.findall(r"\(([^)]*)\)", text or "") for w in group.split()]
    return re.sub(r"\([^)]*\)", " ", text or ""), inside


def _words(text: str) -> list[str]:
    """Whitespace-separated words, with spaced hyphens joined ('Browning - Wilson' -> 'Browning-Wilson')."""
    text = re.sub(r"\s*-\s*", "-", text or "")
    return [w for w in text.split() if fold(w)]


def _drop_suffix(words: list[str], keep: int) -> list[str]:
    """'Charles Toney III' -> 'Charles Toney', if at least `keep` words remain."""
    if len(words) > keep and fold(words[-1]) in SUFFIXES:
        return words[:-1]
    return words


def _given(words: list[str], extra: list[str] = ()) -> list[Given]:
    tokens = [Given(fold(w), is_initials(w), i == 0) for i, w in enumerate(words)]
    tokens += [Given(fold(w), is_initials(w), True) for w in extra]
    if len(words) > 1:  # 'M G' -> 'mg', 'Bo Hyun' -> 'bohyun', 'W. Martin' -> 'wmartin'
        tokens.append(Given(fold("".join(words)), False, False))
    return [t for t in tokens if t.key]


def _surname_keys(words: list[str]) -> set[str]:
    """The whole surname and each of its parts ('Rodriguez Goldstein', 'Barrington-Trimis')."""
    parts = [p for w in words for p in w.split("-")]
    return {k for k in {fold("".join(words)), *(fold(p) for p in parts)} if k}


def usc_readings(usc_name: str) -> list[tuple[list[Given], set[str]]]:
    """The ways to read a USC name as (given names, surname keys).

    The surname is the last word, or the last two words when a given name is left and the first of the two
    isn't an initial ('Jose L Rodriguez Goldstein', 'Charles Mc Kenna'). Every other word, and any name in
    parentheses, is a given name.
    """
    rest, in_parens = _split_parens(usc_name)
    words = _drop_suffix(_words(rest), keep=2)
    if len(words) < 2:
        return []
    readings = [(words[:-1], words[-1:])]
    if len(words) >= 3 and not is_initials(words[-2]):
        readings.append((words[:-2], words[-2:]))
    return [(_given(given, in_parens), _surname_keys(surname)) for given, surname in readings]


def rmp_reading(first: str | None, last: str | None) -> tuple[list[Given], set[str]]:
    """RMP's own split: (given names from firstName, surname keys from lastName)."""
    first_rest, first_parens = _split_parens(first or "")
    last_rest, _ = _split_parens(last or "")
    return _given(_words(first_rest), first_parens), _surname_keys(_drop_suffix(_words(last_rest), keep=1))


def _given_agree(a: Given, b: Given) -> bool:
    """Equal given names agree in any position (middle names included). An initial stands only for a first name:
    'D. Sokol' ~ 'Daniel Sokol', but 'Lenard Smith' isn't 'Stacy L Smith' and 'T.J. Wong' isn't 'Yu Ting Wong'."""
    if a.key == b.key:
        return True
    if not (a.initial or b.initial) or not (a.first and b.first):
        return False
    if a.initial and b.initial:  # 'D.' ~ 'D.J.', but 'T.J.' isn't 'T.R.'
        return (len(a.key) == 1 or len(b.key) == 1) and a.key[0] == b.key[0]
    return a.key[0] == b.key[0]  # 'D.' ~ 'Daniel'


def name_level(usc_name: str, rmp_first: str | None, rmp_last: str | None) -> str | None:
    """FULL (first names agree), INITIAL (surname + first initial only: Michael ~ Mike), or None."""
    rmp_given, rmp_surnames = rmp_reading(rmp_first, rmp_last)
    if not rmp_given or not rmp_surnames:
        return None
    best = None
    for given, surnames in usc_readings(usc_name):
        if not surnames & rmp_surnames:
            continue
        if any(_given_agree(u, r) for u in given for r in rmp_given):
            return FULL
        if {u.key[0] for u in given if u.first} & {r.key[0] for r in rmp_given if r.first}:
            best = INITIAL
    return best


def names_match(usc_name: str, rmp_first: str | None, rmp_last: str | None) -> bool:
    return name_level(usc_name, rmp_first, rmp_last) is not None


def initial_keys(usc_name: str) -> set[tuple[str, str]]:
    """(first initial, surname key) pairs a USC name can be read as: who else an "initial" match could mean."""
    keys = set()
    for given, surnames in usc_readings(usc_name):
        for g in given:
            if g.first:
                keys |= {(g.key[0], s) for s in surnames}
    return keys


def shared_initials(names) -> dict[str, bool]:
    """{name: True if another of these names shares a (first initial, surname) reading with it}."""
    owners: dict[tuple[str, str], set[str]] = {}
    for name in names:
        for key in initial_keys(name):
            owners.setdefault(key, set()).add(name)
    return {name: any(len(owners[k]) > 1 for k in initial_keys(name)) for name in names}


# ─── courses ─────────────────────────────────────────────────────────────────

def course_key(code: str | None) -> str:
    """'PHIL 317' and 'phil317' -> 'PHIL317'. Letters stay: 'PHYS 135A' -> 'PHYS135A'."""
    return re.sub(r"[^A-Z0-9]", "", (code or "").upper())


_COURSE = re.compile(r"([A-Z]*)(\d{3})([A-Z]*)")


class Course(NamedTuple):
    subject: str | None  # None when a review gives only the number ("324")
    number: str          # USC numbers are 3 digits
    letters: str         # 'A' in 135A; '' for none


def parse_review_class(text: str | None) -> Course | None:
    """'PHIL317' -> (PHIL, 317, ''), '324' -> (None, 324, ''), '135A' -> (None, 135, A); 'ENGGRAD' -> None."""
    m = _COURSE.fullmatch(course_key(text))
    return Course(m.group(1) or None, m.group(2), m.group(3)) if m else None


def parse_usc_code(code: str) -> list[Course]:
    """'PHYS 135A' -> [(PHYS, 135, A)]; a cross-listing 'ACAD 203 (AME 201)' -> both courses."""
    found = []
    for part in [re.sub(r"\(.*?\)", " ", code), *re.findall(r"\(([^)]*)\)", code)]:
        m = _COURSE.fullmatch(course_key(part))
        if m and m.group(1):
            found.append(Course(m.group(1), m.group(2), m.group(3)))
    return found


def usc_subject_for(written: str, taught_subjects: set[str]) -> str | None:
    """The subject this name teaches that a review's subject stands for: itself; USC's rename (ITP -> TAC); or an
    abbreviation or misspelling: a prefix either way (CS -> CSCI, PSYCH -> PSYC) or the same letters reordered
    (BAUD -> BUAD). None when nothing fits, or when two subjects do (ENG, for someone teaching ENGL and ENGR)."""
    if written in taught_subjects:
        return written
    fits = {SUBJECT_RENAMES[written]} & taught_subjects if written in SUBJECT_RENAMES else set()
    if len(written) >= 2:
        fits |= {t for t in taught_subjects if len(t) >= 2 and (t.startswith(written) or written.startswith(t)
                                                               or sorted(t) == sorted(written))}
    return fits.pop() if len(fits) == 1 else None


def course_level(review: Course, usc: Course) -> str | None:
    """EXACT, SPLIT (letters differ), NUMBER (the review gives no subject), or None."""
    if review.number != usc.number:
        return None
    if review.subject is None:
        return NUMBER
    if review.subject != usc.subject:
        return None
    return EXACT if review.letters == usc.letters else SPLIT


Taught = dict  # USC course code -> {"code": "PHIL 317", "semesters": ["20253", "20271"]}


def taught_index(rows) -> dict[str, Taught]:
    """{name: {code: {"code", "semesters"}}} from (name, code, semester) rows: every semester the DB holds."""
    index: dict[str, Taught] = {}
    for name, code, semester in rows:
        if not name or not course_key(code):
            continue
        entry = index.setdefault(name, {}).setdefault(code, {"code": code, "semesters": []})
        if semester not in entry["semesters"]:
            entry["semesters"].append(semester)
    for courses in index.values():
        for entry in courses.values():
            entry["semesters"].sort()
    return index


@dataclass
class Evidence:
    level: str | None = None                        # the strongest: EXACT > SPLIT > NUMBER > SUBJECT
    courses: dict = field(default_factory=dict)     # USC code -> {"code", "semesters", "level", "reviews": [...]}
    subjects: list = field(default_factory=list)    # taught subjects some review names (SUBJECT level)
    review_subjects: set = field(default_factory=set)  # every subject the page's reviews name (as USC writes it)
    taught_subjects: set = field(default_factory=set)
    abbreviations: dict = field(default_factory=dict)  # written -> USC subject ('CS' -> 'CSCI')

    def numbers_consistent(self) -> bool:
        """No subject named on the page, or one this name teaches."""
        return not self.review_subjects or bool(self.review_subjects & self.taught_subjects)


def evidence(reviews: list[dict], taught: Taught, abbreviations: bool = True) -> Evidence:
    """Match every review against every course this name teaches or taught (module docstring, rule 3)."""
    usc = [(entry, course) for entry in taught.values() for course in parse_usc_code(entry["code"])]
    ev = Evidence(taught_subjects={course.subject for _entry, course in usc})
    subjects = []
    for review in reviews or []:
        parsed = parse_review_class(review.get("class"))
        if not parsed:
            continue
        abbreviated = False
        if parsed.subject and abbreviations and parsed.subject not in ev.taught_subjects:
            meant = usc_subject_for(parsed.subject, ev.taught_subjects)
            if meant:
                ev.abbreviations[parsed.subject] = meant
                parsed, abbreviated = parsed._replace(subject=meant), True
        if parsed.subject:
            ev.review_subjects.add(parsed.subject)
        matched = False
        for entry, course in usc:
            level = course_level(parsed, course)
            if not level:
                continue
            matched = True
            hit = ev.courses.setdefault(entry["code"], {"code": entry["code"], "semesters": entry["semesters"],
                                                        "level": level, "reviews": [], "abbreviated": False})
            if not any(r is review for r in hit["reviews"]):  # a cross-listed course can match one review twice
                hit["reviews"].append(review)
            hit["abbreviated"] |= abbreviated
            if _RANK[level] > _RANK[hit["level"]]:
                hit["level"] = level
        if not matched and parsed.subject in ev.taught_subjects:
            subjects.append(parsed.subject)
    ev.subjects = sorted(set(subjects))
    levels = [hit["level"] for hit in ev.courses.values()]
    ev.level = max(levels, key=_RANK.get) if levels else (SUBJECT if ev.subjects else None)
    return ev


# ─── the decision ────────────────────────────────────────────────────────────

@dataclass
class Decision:
    status: str                  # confirmed | rejected | not_found
    kind: str                    # main | sub (confirmed); a rejection reason; or not_found
    evidence: str
    chosen: dict | None = None   # the confirmed hit, with its reviews
    level: str | None = None     # the confirmed page's evidence (EXACT, SPLIT, NUMBER, SUBJECT)
    course_ratings: dict = field(default_factory=dict)  # USC code -> the reviews behind that course's rating
    checked: list[dict] = field(default_factory=list)   # every hit read, with its checks (for the report)


def school_id(hit: dict) -> str | None:
    return (hit.get("school") or {}).get("id")


def is_usc(hit: dict) -> bool:
    return school_id(hit) in USC_SCHOOLS


def school_label(hit: dict) -> str:
    sid = school_id(hit)
    if sid == MAIN_SCHOOL_ID:
        return "USC main"
    return USC_SCHOOLS.get(sid) or (hit.get("school") or {}).get("name") or "an unknown school"


def needs_reviews(usc_name: str, hit: dict) -> bool:
    """Reviews are fetched only for a USC hit whose name matches (initial matches included)."""
    return is_usc(hit) and names_match(usc_name, hit.get("firstName"), hit.get("lastName"))


def _rmp_name(hit: dict) -> str:
    return f"{hit.get('firstName') or ''} {hit.get('lastName') or ''}".strip()


def _same_person(a: dict, b: dict) -> bool:
    """Two RMP pages whose names fully agree are one person's duplicates ("Christelle Bovet" and
    "Christelle Fischer-Bovet"); an initial-only likeness ("Mike" / "Michael") is not enough."""
    return name_level(_rmp_name(a), b.get("firstName"), b.get("lastName")) == FULL


def _codes(items, limit=4) -> str:
    items = list(items)
    shown = ", ".join(items[:limit])
    return shown + (f" (+{len(items) - limit} more)" if len(items) > limit else "")


def _course_phrase(hit: dict) -> str:
    """'course MUCO 233A (20271), from MUCO233 reviews (split course)'."""
    head = f"course {hit['code']} ({hit['semesters'][-1]})"
    notes = [{SPLIT: "split course", NUMBER: "no subject written"}.get(hit["level"])]
    notes = [n for n in notes + ["subject abbreviated" if hit.get("abbreviated") else None] if n]
    if not notes:
        return head
    written = sorted({course_key(r.get("class")) for r in hit["reviews"]})
    return f"{head}, from {_codes(written, 3)} reviews ({'; '.join(notes)})"


def check_hit(usc_name: str, taught: Taught, hit: dict, rules: Rules = DEFAULT_RULES,
              initial_shared: bool = False) -> dict:
    """One hit's checks. `hit["reviews"]` is None when they weren't fetched (not needed)."""
    name = name_level(usc_name, hit.get("firstName"), hit.get("lastName"))
    usc = is_usc(hit)
    reviews = hit.get("reviews")
    ev = evidence(reviews, taught, rules.subject_abbreviations) if (name and usc and reviews) else Evidence()
    weak = None
    if not name:
        result = NAME_DIFFERS
    elif not usc:
        result = NOT_USC
    elif not reviews:
        result = NO_REVIEWS
    elif ev.level is None:
        result = NO_COURSE
    else:
        if name == INITIAL and rules.initial_needs_unique and initial_shared:
            weak = "another USC name shares this first initial and surname"
        elif ev.level == SUBJECT and name == INITIAL and rules.subject_needs_full_name:
            weak = "only the subject matches, and only the first initial"
        elif ev.level == NUMBER and rules.number_needs_consistent_subjects and not ev.numbers_consistent():
            weak = (f"only bare course numbers match, and the page's reviews are for "
                    f"{_codes(sorted(ev.review_subjects))}, not a subject taught here")
        result = WEAK if weak else CONFIRMED
    classes = sorted({course_key(r.get("class")) for r in reviews or []} - {""})
    return {"id": hit.get("id"), "firstName": hit.get("firstName"), "lastName": hit.get("lastName"),
            "school": hit.get("school"), "department": hit.get("department"),
            "numRatings": hit.get("numRatings"), "reviews": None if reviews is None else len(reviews),
            "classes": classes, "name": name, "school_ok": usc, "level": ev.level,
            "courses": [{"code": c["code"], "semesters": c["semesters"], "level": c["level"],
                         "reviews": len(c["reviews"])} for c in ev.courses.values()],
            "subjects": ev.subjects, "weak": weak, "result": result, "_evidence": ev}


def _no_proof_evidence(taught: Taught, hit: dict, kind: str, name: str) -> str:
    who = f"name matches ({_rmp_name(hit)}, {school_label(hit)}{', first initial only' if name == INITIAL else ''})"
    if kind == NO_REVIEWS:
        return f"{who}, 0 reviews"
    reviews = hit.get("reviews") or []
    classes = sorted({course_key(r.get("class")) for r in reviews} - {""})
    taught_codes = sorted(entry["code"] for entry in taught.values())
    if not classes:
        return f"{who}, {len(reviews)} reviews, none with a class code"
    return (f"{who}, {len(reviews)} reviews, none for a course or subject taught here: reviews for "
            f"{_codes(classes)}; taught {_codes(taught_codes) or 'nothing on record'}")


def decide(usc_name: str, taught: Taught, hits: list[dict], rules: Rules = DEFAULT_RULES,
           initial_shared: bool = False) -> Decision:
    """Apply the rule to the hits RMP returned for one name (any schools, in search order).

    `initial_shared`: another USC name in our data shares this name's first initial and surname
    (shared_initials), which matters for Rules.initial_needs_unique.
    """
    seen, unique = set(), []
    for hit in hits:
        if hit.get("id") not in seen:
            seen.add(hit.get("id"))
            unique.append(hit)
    checked = [check_hit(usc_name, taught, hit, rules, initial_shared) for hit in unique]
    report = [{k: v for k, v in c.items() if k != "_evidence"} for c in checked]
    if not unique:
        return Decision(NOT_FOUND, NOT_FOUND, "RMP returned nobody for this name at USC", checked=report)

    passing = [(hit, c) for hit, c in zip(unique, checked) if c["result"] == CONFIRMED]
    if passing:
        def strength(hc):
            return (_RANK[hc[1]["level"]], _RANK[hc[1]["name"]])
        top = max(strength(hc) for hc in passing)
        best = [hc for hc in passing if strength(hc) == top]
        if not all(_same_person(best[0][0], h) for h, _c in best[1:]):  # two people pass equally: can't tell which
            names = ", ".join(sorted(_rmp_name(h) for h, _c in best))
            return Decision(REJECTED, AMBIGUOUS, f"ambiguous: {names} pass equally", checked=report)
        hit, c = max(best, key=lambda hc: (hc[0].get("numRatings") or 0, -unique.index(hc[0])))
        ev = c["_evidence"]
        name_note = " (first initial only)" if c["name"] == INITIAL else ""
        if ev.level in COURSE_LEVELS:
            ranked = sorted(ev.courses.values(), key=lambda x: (-_RANK[x["level"]], -len(x["reviews"]),
                                                                  -int(x["semesters"][-1]), x["code"]))
            text = _course_phrase(ranked[0]) + (f", +{len(ranked) - 1} more" if len(ranked) > 1 else "")
        else:
            written = sorted(w for w, meant in ev.abbreviations.items() if meant in ev.subjects)
            text = f"subject {_codes(ev.subjects)} (overall rating only{'; reviews say ' + _codes(written) if written else ''})"
        evidence_text = f"name{name_note} + {school_label(hit)} + {text}"
        if len(passing) > 1:
            evidence_text += f"; {len(passing)} pages passed, the strongest kept"
        kind = "main" if school_id(hit) == MAIN_SCHOOL_ID else "sub"
        ratings = {code: matched["reviews"] for code, matched in ev.courses.items()}
        return Decision(CONFIRMED, kind, evidence_text, chosen=hit, level=ev.level, course_ratings=ratings,
                        checked=report)

    for name in (FULL, INITIAL):  # the best near miss: the name and school matched, the closest name first
        for kind in (WEAK, NO_COURSE, NO_REVIEWS):
            for hit, c in zip(unique, checked):
                if c["result"] == kind and c["name"] == name:
                    text = (f"name matches ({_rmp_name(hit)}, {school_label(hit)}), evidence not accepted: "
                            f"{c['weak']}" if kind == WEAK else _no_proof_evidence(taught, hit, kind, c["name"]))
                    return Decision(REJECTED, kind, text, checked=report)
    for hit, c in zip(unique, checked):
        if c["result"] == NOT_USC:
            return Decision(REJECTED, NOT_USC,
                            f"name matches ({_rmp_name(hit)}) but the page's school is "
                            f"{(hit.get('school') or {}).get('name') or 'unknown'}, not USC", checked=report)
    closest = ", ".join(f"{_rmp_name(h)} ({school_label(h)})" for h in unique[:3])
    return Decision(REJECTED, NAME_DIFFERS, f"no name matches; RMP's closest: {closest}", checked=report)
