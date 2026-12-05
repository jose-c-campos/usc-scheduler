"""The RMP gate's rule, as pure functions (no I/O): is this RateMyProfessors page this USC professor's?

The user's rule (2026-12-05; claude/RMP_FIX_HANDOFF.md §3.1). A page is accepted for a USC name only when
all three hold, otherwise the name gets no rating:

1. School: the page's own school (RMP's `school.id`, not just the search filter) is USC on RMP: the main
   "University of Southern California" page or one of its 7 sub-schools.
2. Name: first and last name equal, ignoring case, accents, punctuation, hyphens and spaces
   ("T.J. Wong" = "TJ Wong"). Variants come only from the two names themselves, never from a nickname list:
   a second name in parentheses ("Eunjin (Anna) Kim"), any given name listed ("W. Martin Kast" ~ "Martin
   Kast"), a first-name initial ("D. Sokol" ~ "Daniel Sokol"), a compound or hyphenated surname's full form
   or either part ("Barrington-Trimis" ~ "Barrington"). A generational suffix (Jr, Sr, II, III, IV) isn't
   part of the last name (the user, 2026-12-05).
3. Course: at least one review is for a course this name teaches or taught in a semester the DB holds,
   by exact code after removing spaces and punctuation ("PHIL317" = "PHIL 317"; "PHYS135" is not
   "PHYS 135A"). The same subject or school doesn't count, and RMP's department is never evidence.

No reviews, or none for such a course: no rating, even for an exact name. When several pages pass (RMP
duplicates of one person), the one with the most ratings wins.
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

CONFIRMED, REJECTED, NOT_FOUND = "confirmed", "rejected", "not_found"
# Why a name got no rating. NO_REVIEWS and NO_COURSE are "the name matches, but there's no proof".
NO_REVIEWS, NO_COURSE, NOT_USC, NAME_DIFFERS = "no_reviews", "no_course", "school_not_usc", "name_differs"
NO_PROOF = (NO_REVIEWS, NO_COURSE)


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


def _given_compatible(a: Given, b: Given) -> bool:
    """Equal given names match in any position (middle names included). An initial stands only for a first name:
    'D. Sokol' ~ 'Daniel Sokol', but 'Lenard Smith' isn't 'Stacy L Smith' and 'T.J. Wong' isn't 'Yu Ting Wong'."""
    if a.key == b.key:
        return True
    if not (a.initial or b.initial) or not (a.first and b.first):
        return False
    if a.initial and b.initial:  # 'D.' ~ 'D.J.', but 'T.J.' isn't 'T.R.'
        return (len(a.key) == 1 or len(b.key) == 1) and a.key[0] == b.key[0]
    return a.key[0] == b.key[0]  # 'D.' ~ 'Daniel'


def names_match(usc_name: str, rmp_first: str | None, rmp_last: str | None) -> bool:
    """First and last name equal, with only the variants written in the two names (module docstring)."""
    rmp_given, rmp_surnames = rmp_reading(rmp_first, rmp_last)
    if not rmp_given or not rmp_surnames:
        return False
    for given, surnames in usc_readings(usc_name):
        if surnames & rmp_surnames and any(_given_compatible(u, r) for u in given for r in rmp_given):
            return True
    return False


# ─── courses ─────────────────────────────────────────────────────────────────

def course_key(code: str | None) -> str:
    """'PHIL 317' and 'phil317' -> 'PHIL317'. Letters stay: 'PHYS 135A' -> 'PHYS135A' (not 'PHYS135')."""
    return re.sub(r"[^A-Z0-9]", "", (code or "").upper())


Taught = dict  # course_key -> {"code": "PHIL 317", "semesters": ["20253", "20271"]}


def taught_index(rows) -> dict[str, Taught]:
    """{name: {course_key: {"code", "semesters"}}} from (name, code, semester) rows: every semester the DB holds."""
    index: dict[str, Taught] = {}
    for name, code, semester in rows:
        key = course_key(code)
        if not name or not key:
            continue
        entry = index.setdefault(name, {}).setdefault(key, {"code": code, "semesters": []})
        if semester not in entry["semesters"]:
            entry["semesters"].append(semester)
    for courses in index.values():
        for entry in courses.values():
            entry["semesters"].sort()
    return index


def course_matches(reviews: list[dict], taught: Taught) -> list[dict]:
    """The courses this name taught that the reviews are for, most-reviewed first."""
    counts: dict[str, int] = {}
    for review in reviews or []:
        key = course_key(review.get("class"))
        if key and key in taught:
            counts[key] = counts.get(key, 0) + 1
    def latest(key):  # ties go to the course taught most recently
        semesters = [s for s in taught[key]["semesters"] if str(s).isdigit()]
        return -int(max(semesters)) if semesters else 0
    return [{"code": taught[k]["code"], "semesters": taught[k]["semesters"], "reviews": n}
            for k, n in sorted(counts.items(), key=lambda kv: (-kv[1], latest(kv[0]), kv[0]))]


# ─── the decision ────────────────────────────────────────────────────────────

@dataclass
class Decision:
    status: str                  # confirmed | rejected | not_found
    kind: str                    # main | sub (confirmed); a NO_PROOF / NOT_USC / NAME_DIFFERS reason; or not_found
    evidence: str
    chosen: dict | None = None   # the confirmed hit, with its reviews
    checked: list[dict] = field(default_factory=list)  # every hit read, with its checks (for the report)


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
    """Reviews are fetched only for a USC hit whose name matches: strangers' reviews are never downloaded."""
    return is_usc(hit) and names_match(usc_name, hit.get("firstName"), hit.get("lastName"))


def _rmp_name(hit: dict) -> str:
    return f"{hit.get('firstName') or ''} {hit.get('lastName') or ''}".strip()


def _codes(items, limit=4) -> str:
    items = list(items)
    shown = ", ".join(items[:limit])
    return shown + (f" (+{len(items) - limit} more)" if len(items) > limit else "")


def check_hit(usc_name: str, taught: Taught, hit: dict) -> dict:
    """One hit's three checks. `hit["reviews"]` is None when they weren't fetched (not needed)."""
    name_ok = names_match(usc_name, hit.get("firstName"), hit.get("lastName"))
    usc = is_usc(hit)
    reviews = hit.get("reviews")
    matches = course_matches(reviews, taught) if (name_ok and usc and reviews) else []
    if not name_ok:
        kind = NAME_DIFFERS
    elif not usc:
        kind = NOT_USC
    elif not reviews:
        kind = NO_REVIEWS
    elif not matches:
        kind = NO_COURSE
    else:
        kind = CONFIRMED
    return {"id": hit.get("id"), "firstName": hit.get("firstName"), "lastName": hit.get("lastName"),
            "school": hit.get("school"), "department": hit.get("department"),
            "numRatings": hit.get("numRatings"), "reviews": None if reviews is None else len(reviews),
            "name_ok": name_ok, "school_ok": usc, "courses": matches, "result": kind}


def _no_proof_evidence(usc_name: str, taught: Taught, hit: dict, kind: str) -> str:
    who = f"name matches ({_rmp_name(hit)}, {school_label(hit)})"
    if kind == NO_REVIEWS:
        return f"{who}, 0 reviews"
    reviews = hit.get("reviews") or []
    classes = sorted({course_key(r.get("class")) for r in reviews} - {""})
    taught_codes = sorted(entry["code"] for entry in taught.values())
    if not classes:
        return f"{who}, {len(reviews)} reviews, none with a class code"
    return (f"{who}, {len(reviews)} reviews, none for a course taught here: reviews for {_codes(classes)}; "
            f"taught {_codes(taught_codes) or 'nothing on record'}")


def decide(usc_name: str, taught: Taught, hits: list[dict]) -> Decision:
    """Apply the rule to the hits RMP returned for one name (any schools, in search order)."""
    seen, unique = set(), []
    for hit in hits:
        if hit.get("id") not in seen:
            seen.add(hit.get("id"))
            unique.append(hit)
    checked = [check_hit(usc_name, taught, hit) for hit in unique]
    if not unique:
        return Decision(NOT_FOUND, NOT_FOUND, "RMP returned nobody for this name at USC", checked=checked)

    passing = [(hit, c) for hit, c in zip(unique, checked) if c["result"] == CONFIRMED]
    if passing:
        # The most-rated page wins; ties keep search order (main school first).
        hit, c = max(passing, key=lambda hc: (hc[0].get("numRatings") or 0, -unique.index(hc[0])))
        top = c["courses"][0]
        evidence = f"name + {school_label(hit)} + course {top['code']} ({top['semesters'][-1]})"
        if len(c["courses"]) > 1:
            evidence += f", +{len(c['courses']) - 1} more"
        if len(passing) > 1:
            evidence += f"; {len(passing)} pages passed, the most-rated kept"
        kind = "main" if school_id(hit) == MAIN_SCHOOL_ID else "sub"
        return Decision(CONFIRMED, kind, evidence, chosen=hit, checked=checked)

    for kind in (NO_COURSE, NO_REVIEWS):  # the best near miss: the name and school matched
        for hit, c in zip(unique, checked):
            if c["result"] == kind:
                return Decision(REJECTED, kind, _no_proof_evidence(usc_name, taught, hit, kind), checked=checked)
    for hit, c in zip(unique, checked):
        if c["result"] == NOT_USC:
            return Decision(REJECTED, NOT_USC,
                            f"name matches ({_rmp_name(hit)}) but the page's school is "
                            f"{(hit.get('school') or {}).get('name') or 'unknown'}, not USC", checked=checked)
    closest = ", ".join(f"{_rmp_name(h)} ({school_label(h)})" for h in unique[:3])
    return Decision(REJECTED, NAME_DIFFERS, f"no name matches; RMP's closest: {closest}", checked=checked)
