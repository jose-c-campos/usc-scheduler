"""The RMP gate's rule (database/rmp_match.py): name + USC school + a review for a course this name taught.

Cases come from real USC listings and real RMP mix-ups found on 2026-12-04/05 (claude/RMP_FIX_HANDOFF.md §2-§3):
37 different Davids shared David Albertson's page, three Everetts shared one page, and so on.
"""
import pytest

from database import rmp_match
from database.rmp_match import (CONFIRMED, MAIN_SCHOOL_ID, NAME_DIFFERS, NO_COURSE, NO_REVIEWS, NOT_FOUND,
                                NOT_USC, REJECTED, course_key, course_matches, decide, is_initials, names_match,
                                taught_index)

LAW = "U2Nob29sLTEzMTAz"
MARSHALL = "U2Nob29sLTE3NTgx"
OTHER = "U2Nob29sLTk5OTk="  # not a USC school


def hit(teacher_id, first, last, school=MAIN_SCHOOL_ID, reviews=None, n=None, department="Philosophy"):
    return {"id": teacher_id, "firstName": first, "lastName": last, "department": department,
            "school": {"id": school, "name": rmp_match.USC_SCHOOLS.get(school, "Some Other University")},
            "avgRating": 4.0, "numRatings": len(reviews or []) if n is None else n, "reviews": reviews}


def review(cls, quality=5, difficulty=2):
    return {"class": cls, "qualityRating": quality, "difficultyRating": difficulty, "wouldTakeAgain": 1,
            "date": "2025-04-01 00:00:00 +0000 UTC", "comment": "Clear lectures."}


def taught(*pairs):
    """taught(("PHIL 317", "20271"), ...) for one name."""
    return taught_index([("X", code, semester) for code, semester in pairs])["X"]


# ─── names ───────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("usc, first, last", [
    ("David Albertson", "David", "Albertson"),
    ("T.J. Wong", "TJ", "Wong"),                          # punctuation ignored
    ("José García", "Jose", "Garcia"),                    # accents ignored
    ("Amy O'Neal", "Amy", "ONeal"),
    ("Eunjin (Anna) Kim", "Anna", "Kim"),                 # a second name USC writes in parentheses
    ("Eunjin (Anna) Kim", "Eunjin", "Kim"),
    ("W. Martin Kast", "Martin", "Kast"),                 # a middle name the professor goes by
    ("Martin Kast", "W. Martin", "Kast"),                 # ... or written in RMP's value
    ("Charles Brad Sparks", "Brad", "Sparks"),
    ("D. Sokol", "Daniel", "Sokol"),                      # an initial (the user, 2026-12-05: with the course match)
    ("Daniel Sokol", "D.", "Sokol"),
    ("T.J. Wong", "Thomas", "Wong"),
    ("M G Lord", "MG", "Lord"),
    ("J. D. Schramm II", "J.D.", "Schramm"),              # initials, and a generational suffix
    ("Charles Toney III", "Charles", "Toney"),
    ("Jessica Barrington-Trimis", "Jessica", "Barrington"),  # either part of a hyphenated surname
    ("Jessica Barrington", "Jessica", "Barrington-Trimis"),
    ("Jose L Rodriguez Goldstein", "Jose", "Rodriguez Goldstein"),  # a compound surname, full or either part
    ("Jose L Rodriguez Goldstein", "Jose", "Rodriguez-Goldstein"),
    ("Jose L Rodriguez Goldstein", "Jose", "Rodriguez"),
    ("Jose L Rodriguez Goldstein", "Jose", "Goldstein"),
    ("Jennifer de la Fuente", "Jennifer", "de la Fuente"),
    ("Charles Mc Kenna", "Charles", "McKenna"),
    ("Danielle Van lier", "Danielle", "Van Lier"),
    ("Breanna Browning - Wilson", "Breanna", "Browning-Wilson"),
    ("Nathan O' Malley", "Nathan", "O'Malley"),
])
def test_names_that_match(usc, first, last):
    assert names_match(usc, first, last)


@pytest.mark.parametrize("usc, first, last", [
    ("David Arnay", "David", "Albertson"),                # the 37 Davids: same first name, other surname
    ("David Barnhart", "David", "Albertson"),
    ("Dino Everett", "Percival", "Everett"),              # the Everetts: same surname, other first name
    ("Seymour Everett", "Percival", "Everett"),
    ("Jaelin Smith", "Sheniece", "Smith"),
    ("Adam Hughes", "Finola", "Hughes"),
    ("Bill Smith", "William", "Smith"),                   # no nickname list (the user, 2026-12-05)
    ("Michael Chen", "Mike Shuo-Wei", "Chen"),
    ("D. Sokol", "Ann", "Sokol"),                         # an initial must agree
    ("T.J. Wong", "T.R.", "Wong"),
    ("T.J. Wong", "Yu Ting", "Wong"),                     # an initial stands for a first name, not a middle one
    ("Lenard Smith", "Stacy L", "Smith"),                 # (both found in the Phase 2 sample, 2026-12-05)
    ("Brad Sparks", "Charles", "Sparks"),                 # RMP's first name isn't one USC lists
    ("Kim", "Anna", "Kim"),                               # one word: never a match
    ("Anna Kim", "", "Kim"),
    ("Anna Kim", "Anna", ""),
])
def test_names_that_dont_match(usc, first, last):
    assert not names_match(usc, first, last)


@pytest.mark.parametrize("token, expected", [
    ("D.", True), ("J", True), ("T.J.", True), ("A.T.", True), ("d.", True),
    ("TJ", False), ("St.", False), ("Mc", False), ("O'", False), ("Anna", False),
])
def test_is_initials(token, expected):
    assert is_initials(token) is expected


# ─── courses ─────────────────────────────────────────────────────────────────

def test_course_codes_compare_without_spaces_or_case():
    assert course_key("PHIL 317") == course_key("phil317") == course_key("PHIL-317") == "PHIL317"


def test_a_missing_letter_is_another_course():
    """The user, 2026-12-05: USC split PHYS 135 into 135A and 135B, so PHYS135 doesn't count for PHYS 135A."""
    assert course_key("PHYS135") != course_key("PHYS 135A")
    assert course_matches([review("PHYS135")], taught(("PHYS 135A", "20271"))) == []


def test_taught_index_keeps_every_semester():
    index = taught_index([("Ann Lee", "PHIL 317", "20271"), ("Ann Lee", "PHIL 317", "20253"),
                          ("Ann Lee", "CORE 102", "20263"), ("Bo Li", "MATH 125", "20271")])
    assert index["Ann Lee"]["PHIL317"] == {"code": "PHIL 317", "semesters": ["20253", "20271"]}
    assert set(index["Ann Lee"]) == {"PHIL317", "CORE102"}


def test_course_matches_count_reviews_per_course():
    matches = course_matches([review("PHIL317"), review("PHIL317"), review("REL125"), review("HIST100"),
                              review(""), review(None)],
                             taught(("PHIL 317", "20271"), ("REL 125", "20253")))
    assert matches == [{"code": "PHIL 317", "semesters": ["20271"], "reviews": 2},
                       {"code": "REL 125", "semesters": ["20253"], "reviews": 1}]


# ─── decisions ───────────────────────────────────────────────────────────────

ALBERTSON_REVIEWS = [review("PHIL317"), review("REL125"), review("CORE102", quality=4), review("ARLT100")]


def albertson_page(reviews=ALBERTSON_REVIEWS):
    return hit("T-ALBERTSON", "David", "Albertson", reviews=reviews)


def test_the_david_page_confirms_only_david_albertson():
    yes = decide("David Albertson", taught(("PHIL 317", "20271"), ("CORE 102", "20263")), [albertson_page()])
    assert (yes.status, yes.kind) == (CONFIRMED, "main")
    assert yes.chosen["id"] == "T-ALBERTSON"
    assert yes.evidence == "name + USC main + course PHIL 317 (20271), +1 more"  # ties: latest term
    for other, course in (("David Arnay", "MUJZ 141B"), ("David Barnhart", "ASTE 291")):
        no = decide(other, taught((course, "20271")), [albertson_page(reviews=None)])
        assert (no.status, no.kind) == (REJECTED, NAME_DIFFERS)
        assert "David Albertson (USC main)" in no.evidence


def test_the_everetts_dont_share_a_page():
    page = hit("T-EVERETT", "Percival", "Everett", reviews=None)
    for name in ("Dino Everett", "Seymour Everett"):
        assert decide(name, taught(("CTCS 190", "20271")), [page]).kind == NAME_DIFFERS
    assert decide("Percival Everett", taught(("ENGL 105", "20271")),
                  [hit("T-EVERETT", "Percival", "Everett", reviews=[review("ENGL105")])]).status == CONFIRMED


def test_a_course_taught_only_in_an_older_semester_still_confirms():
    """The user, 2026-12-05: a professor teaching a course for the first time is confirmed by older courses."""
    d = decide("David Albertson", taught(("PHIL 999", "20271"), ("REL 125", "20253")), [albertson_page()])
    assert d.status == CONFIRMED
    assert d.evidence == "name + USC main + course REL 125 (20253)"


def test_the_same_subject_is_not_the_same_course():
    d = decide("David Albertson", taught(("PHIL 101", "20271")), [albertson_page()])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    assert "reviews for ARLT100, CORE102, PHIL317, REL125; taught PHIL 101" in d.evidence


def test_an_exact_name_with_no_reviews_gets_no_rating():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")), [hit("T-ERIN", "Erin", "Exact", reviews=[])])
    assert (d.status, d.kind) == (REJECTED, NO_REVIEWS)
    assert d.evidence == "name matches (Erin Exact, USC main), 0 reviews"


def test_reviews_without_class_codes_prove_nothing():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")),
               [hit("T-ERIN", "Erin", "Exact", reviews=[review(""), review(None)])])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    assert "none with a class code" in d.evidence


def test_a_matching_department_is_not_evidence():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")),
               [hit("T-ERIN", "Erin", "Exact", department="Writing", reviews=[review("ENGL101")])])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)


def test_the_page_must_be_a_usc_school_even_with_name_and_course():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")),
               [hit("T-ERIN", "Erin", "Exact", school=OTHER, reviews=[review("WRIT150")])])
    assert (d.status, d.kind) == (REJECTED, NOT_USC)
    assert "Some Other University" in d.evidence


def test_a_hit_with_no_school_is_not_usc():
    page = hit("T-ERIN", "Erin", "Exact", reviews=[review("WRIT150")])
    page["school"] = None
    assert decide("Erin Exact", taught(("WRIT 150", "20271")), [page]).kind == NOT_USC


def test_a_sub_school_page_confirms_as_sub():
    d = decide("Lena Law", taught(("LAW 559", "20263")),
               [hit("T-LAW", "Lena", "Law", school=LAW, reviews=[review("LAW559")])])
    assert (d.status, d.kind) == (CONFIRMED, "sub")
    assert d.evidence == "name + USC School of Law + course LAW 559 (20263)"


def test_two_passing_pages_keep_the_most_rated():
    few = hit("T-FEW", "Mia", "Marshall", school=MARSHALL, reviews=[review("BUAD307")], n=3)
    many = hit("T-MANY", "Mia", "Marshall", school=MARSHALL, reviews=[review("BUAD307")] * 2, n=40)
    d = decide("Mia Marshall", taught(("BUAD 307", "20271")), [few, many])
    assert d.chosen["id"] == "T-MANY"
    assert d.evidence.endswith("2 pages passed, the most-rated kept")


def test_nobody_returned_is_not_found():
    d = decide("Nora Nobody", taught(("WRIT 150", "20271")), [])
    assert (d.status, d.kind) == (NOT_FOUND, NOT_FOUND)


def test_the_best_near_miss_explains_the_rejection():
    """A name+school match without proof is reported ahead of strangers RMP listed first."""
    stranger = hit("T-1", "Norah", "Nobel", reviews=None)
    exact = hit("T-2", "Nora", "Nobody", reviews=[review("HIST100")])
    d = decide("Nora Nobody", taught(("CHEM 105A", "20271")), [stranger, exact])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    assert d.evidence.startswith("name matches (Nora Nobody, USC main), 1 reviews, none for a course taught here")
    assert [c["result"] for c in d.checked] == [NAME_DIFFERS, NO_COURSE]


def test_duplicate_hits_are_read_once():
    d = decide("David Albertson", taught(("PHIL 317", "20271")), [albertson_page(), albertson_page()])
    assert len(d.checked) == 1


def test_needs_reviews_only_for_usc_name_matches():
    assert rmp_match.needs_reviews("David Albertson", hit("1", "David", "Albertson"))
    assert not rmp_match.needs_reviews("David Arnay", hit("1", "David", "Albertson"))
    assert not rmp_match.needs_reviews("David Albertson", hit("1", "David", "Albertson", school=OTHER))


def test_the_school_list_is_main_then_seven_sub_schools():
    assert list(rmp_match.USC_SCHOOLS)[0] == MAIN_SCHOOL_ID
    assert len(rmp_match.SUB_SCHOOL_IDS) == 7 and MAIN_SCHOOL_ID not in rmp_match.SUB_SCHOOL_IDS
