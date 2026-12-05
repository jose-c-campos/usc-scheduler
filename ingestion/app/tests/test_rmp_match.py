"""The RMP gate's rule (database/rmp_match.py): name + USC school + evidence from the reviews.

Cases come from real USC listings and real RMP mix-ups (claude/RMP_FIX_HANDOFF.md §2-§3): 37 different Davids
shared David Albertson's page, three Everetts shared one page; and from the Phase 2 sample (2026-12-05): Chris
Roze's MUCO233 reviews for MUCO 233A, Ben Meiselas's "324" reviews for LAW 324, Mike/Michael Chen.
"""
import pytest

from database import rmp_match
from database.rmp_match import (AMBIGUOUS, AS_WRITTEN, CONFIRMED, EXACT, FULL, INITIAL, MAIN_SCHOOL_ID,
                                NAME_DIFFERS, NO_COURSE, NO_REVIEWS, NOT_FOUND, NOT_USC, NUMBER, REJECTED, SPLIT,
                                SUBJECT, WEAK, Course, course_key, decide, evidence, is_initials, name_level,
                                parse_review_class, parse_usc_code, shared_initials, taught_index)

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
    ("D. Sokol", "Daniel", "Sokol"),                      # a first-name initial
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
def test_first_names_that_agree(usc, first, last):
    assert name_level(usc, first, last) == FULL


@pytest.mark.parametrize("usc, first, last", [
    ("Michael Chen", "Mike", "Chen"),                     # the user's rule (2026-12-05): first initial + surname
    ("Michael Chen", "Mike Shuo-Wei", "Chen"),
    ("David Smith", "Daniel", "Smith"),
    ("Kimberly Ferrario", "Kim", "Ferrario"),
    ("T.J. Wong", "T.R.", "Wong"),
])
def test_first_initial_and_surname_only(usc, first, last):
    assert name_level(usc, first, last) == INITIAL


@pytest.mark.parametrize("usc, first, last", [
    ("David Arnay", "David", "Albertson"),                # the 37 Davids: same first name, other surname
    ("David Barnhart", "David", "Albertson"),
    ("Dino Everett", "Percival", "Everett"),              # the Everetts: other first initial
    ("Seymour Everett", "Percival", "Everett"),
    ("Jaelin Smith", "Sheniece", "Smith"),
    ("Adam Hughes", "Finola", "Hughes"),
    ("Bill Smith", "William", "Smith"),                   # no nickname list
    ("D. Sokol", "Ann", "Sokol"),
    ("Brad Sparks", "Charles", "Sparks"),                 # RMP's first name isn't one USC lists
    ("T.J. Wong", "Yu Ting", "Wong"),                     # an initial stands for a first name, not a middle one
    ("Lenard Smith", "Stacy L", "Smith"),                 # (both found in the Phase 2 sample, 2026-12-05)
    ("Kim", "Anna", "Kim"),                               # one word: never a match
    ("Anna Kim", "", "Kim"),
    ("Anna Kim", "Anna", ""),
])
def test_names_that_dont_match(usc, first, last):
    assert name_level(usc, first, last) is None


@pytest.mark.parametrize("token, expected", [
    ("D.", True), ("J", True), ("T.J.", True), ("A.T.", True), ("d.", True),
    ("TJ", False), ("St.", False), ("Mc", False), ("O'", False), ("Anna", False),
])
def test_is_initials(token, expected):
    assert is_initials(token) is expected


def test_who_shares_a_first_initial_and_surname_at_usc():
    shared = shared_initials(["Michael Chen", "Mike Shuo-Wei Chen", "Meng Chen", "D. Sokol", "Feifei Qian",
                              "Feng Qian", "Eunjin (Anna) Kim", "Andrew Kim"])
    assert shared == {"Michael Chen": True, "Mike Shuo-Wei Chen": True, "Meng Chen": True, "D. Sokol": False,
                      "Feifei Qian": True, "Feng Qian": True, "Eunjin (Anna) Kim": True, "Andrew Kim": True}


# ─── courses ─────────────────────────────────────────────────────────────────

def test_course_codes_compare_without_spaces_or_case():
    assert course_key("PHIL 317") == course_key("phil317") == course_key("PHIL-317") == "PHIL317"


@pytest.mark.parametrize("text, parsed", [
    ("PHIL317", Course("PHIL", "317", "")), ("phil 317", Course("PHIL", "317", "")),
    ("MUCO233A", Course("MUCO", "233", "A")), ("324", Course(None, "324", "")), ("135A", Course(None, "135", "A")),
    ("ENGGRAD", None), ("35363", None), ("", None), (None, None),
])
def test_parse_review_class(text, parsed):
    assert parse_review_class(text) == parsed


def test_a_cross_listed_usc_course_has_both_codes():
    assert parse_usc_code("ACAD 203 (AME 201)") == [Course("ACAD", "203", ""), Course("AME", "201", "")]
    assert parse_usc_code("PHYS 135A") == [Course("PHYS", "135", "A")]


@pytest.mark.parametrize("review_class, usc_code, level", [
    ("PHIL317", "PHIL 317", EXACT),
    ("MUCO233", "MUCO 233A", SPLIT),     # the user, 2026-12-05: a course split into parts (Chris Roze)
    ("PHYS135", "PHYS 135A", SPLIT),
    ("PHYS135A", "PHYS 135", SPLIT),     # and the other way round
    ("PHYS135B", "PHYS 135A", SPLIT),    # the other part
    ("324", "LAW 324", NUMBER),          # the user, 2026-12-05: no subject written (Ben Meiselas)
    ("135A", "PHYS 135B", NUMBER),       # ... with the split rule too
    ("AME201", "ACAD 203 (AME 201)", EXACT),
    ("ACAD203", "ACAD 203 (AME 201)", EXACT),
    ("PHIL101", "PHIL 317", SUBJECT),    # the same subject only: the overall rating only
    ("ENG234", "ENGL 407", SUBJECT),     # the user, 2026-12-05: an abbreviated subject counts (Percival Everett)
    ("CS104", "CSCI 104", EXACT),        # CS for CSCI (3,039 stored reviews)
    ("BAUD304", "BUAD 304", EXACT),      # a typo: the same letters reordered
    ("ITP115", "TAC 115", EXACT),        # USC renamed ITP to TAC and kept the numbers
    ("PSYCH100", "PSYC 100", EXACT),     # USC's subject is a prefix of the written one
    ("CALC125", "MATH 125", None),       # not an abbreviation of MATH
    ("BUAD304", "WRIT 340", None),
    ("308", "WRIT 340", None),
])
def test_evidence_levels(review_class, usc_code, level):
    assert evidence([review(review_class)], taught((usc_code, "20271"))).level == level


def test_an_abbreviation_that_fits_two_subjects_counts_for_neither():
    assert evidence([review("ENG101")], taught(("ENGL 101", "20271"), ("ENGR 102", "20271"))).level is None


def test_abbreviations_can_be_switched_off_for_comparisons():
    assert evidence([review("CS104")], taught(("CSCI 104", "20271")), abbreviations=False).level is None


def test_the_evidence_says_when_a_subject_was_abbreviated():
    page = hit("T-GOV", "Ramesh", "Govindan", reviews=[review("CS353"), review("555")])
    d = decide("Ramesh Govindan", taught(("CSCI 353", "20271"), ("CSCI 656", "20263")), [page])
    assert d.evidence == "name + USC main + course CSCI 353 (20271), from CS353 reviews (subject abbreviated)"
    everett = hit("T-EV", "Percival", "Everett", reviews=[review("ENG234"), review("ENGGRAD")])
    d = decide("Percival Everett", taught(("ENGL 407", "20271")), [everett])
    assert d.evidence == "name + USC main + subject ENGL (overall rating only; reviews say ENG)"


def test_taught_index_keeps_every_semester():
    index = taught_index([("Ann Lee", "PHIL 317", "20271"), ("Ann Lee", "PHIL 317", "20253"),
                          ("Ann Lee", "CORE 102", "20263"), ("Bo Li", "MATH 125", "20271")])
    assert index["Ann Lee"]["PHIL 317"] == {"code": "PHIL 317", "semesters": ["20253", "20271"]}
    assert set(index["Ann Lee"]) == {"PHIL 317", "CORE 102"}


def test_course_ratings_come_from_the_reviews_each_course_matched():
    ev = evidence([review("MUCO233", 4), review("MUCO233A", 5), review("233", 3), review("MUCO130", 1),
                   review("HIST100", 2)],
                  taught(("MUCO 233A", "20271"), ("MUCO 233B", "20271"), ("MUCO 133A", "20263")))
    assert ev.level == EXACT
    assert {code: sorted(r["qualityRating"] for r in c["reviews"]) for code, c in ev.courses.items()} == {
        "MUCO 233A": [3, 4, 5], "MUCO 233B": [3, 4, 5]}   # MUCO130 is the subject only: no course rating
    assert ev.subjects == ["MUCO"]                        # listed, but course evidence outranks the subject


# ─── decisions ───────────────────────────────────────────────────────────────

ALBERTSON_REVIEWS = [review("PHIL317"), review("REL125"), review("CORE102", quality=4), review("ARLT100")]


def albertson_page(reviews=ALBERTSON_REVIEWS):
    return hit("T-ALBERTSON", "David", "Albertson", reviews=reviews)


def test_the_david_page_confirms_only_david_albertson():
    yes = decide("David Albertson", taught(("PHIL 317", "20271"), ("CORE 102", "20263")), [albertson_page()])
    assert (yes.status, yes.kind, yes.level) == (CONFIRMED, "main", EXACT)
    assert yes.chosen["id"] == "T-ALBERTSON"
    assert yes.evidence == "name + USC main + course PHIL 317 (20271), +1 more"  # ties: the latest term first
    assert set(yes.course_ratings) == {"PHIL 317", "CORE 102"}
    for other, course in (("David Arnay", "MUJZ 141B"), ("David Barnhart", "ASTE 291")):
        no = decide(other, taught((course, "20271")), [albertson_page(reviews=None)])
        assert (no.status, no.kind) == (REJECTED, NAME_DIFFERS)
        assert "David Albertson (USC main)" in no.evidence


def test_the_everetts_dont_share_a_page():
    page = hit("T-EVERETT", "Percival", "Everett", reviews=None)
    for name in ("Dino Everett", "Seymour Everett"):
        assert decide(name, taught(("CTCS 190", "20271")), [page]).kind == NAME_DIFFERS


def test_a_course_taught_only_in_an_older_semester_still_confirms():
    """The user, 2026-12-05: a professor teaching a course for the first time is confirmed by older courses."""
    d = decide("David Albertson", taught(("PHIL 999", "20271"), ("REL 125", "20253")), [albertson_page()])
    assert (d.status, d.level) == (CONFIRMED, EXACT)
    assert d.evidence == "name + USC main + course REL 125 (20253)"


def test_a_split_course_confirms_with_its_course_rating():
    """Chris Roze: reviews for MUCO 233, teaches MUCO 233A and 233B (the user, 2026-12-05)."""
    page = hit("T-ROZE", "Chris", "Roze", reviews=[review("MUCO233"), review("MUCO233", 3), review("MUCO130")])
    d = decide("Chris Roze", taught(("MUCO 233A", "20271"), ("MUCO 233B", "20271"), ("MUCO 133A", "20263")), [page])
    assert (d.status, d.level) == (CONFIRMED, SPLIT)
    assert d.evidence.startswith("name + USC main + course MUCO 233A (20271), from MUCO233 reviews (split course)")
    assert set(d.course_ratings) == {"MUCO 233A", "MUCO 233B"}


def test_a_bare_course_number_confirms_with_its_course_rating():
    """Ben Meiselas: reviews written "324", teaches LAW 324 (the user, 2026-12-05)."""
    page = hit("T-MEIS", "Ben", "Meiselas", department="Law", reviews=[review("324")] * 3)
    d = decide("Ben Meiselas", taught(("LAW 324", "20263")), [page])
    assert (d.status, d.level) == (CONFIRMED, NUMBER)
    assert d.evidence == "name + USC main + course LAW 324 (20263), from 324 reviews (no subject written)"
    assert list(d.course_ratings) == ["LAW 324"]


def test_the_same_subject_confirms_the_overall_rating_only():
    d = decide("David Albertson", taught(("PHIL 101", "20271")), [albertson_page()])
    assert (d.status, d.level) == (CONFIRMED, SUBJECT)
    assert d.evidence == "name + USC main + subject PHIL (overall rating only)"
    assert d.course_ratings == {}


def test_michael_chen_doesnt_get_mike_chens_ee_page():
    """USC's Michael Chen teaches Bovard College program courses, no EE: the EE page isn't his."""
    mike = hit("T-MIKE", "Mike", "Chen", department="Engineering",
               reviews=[review("EE479"), review("EE536A"), review("EE536B")])
    d = decide("Michael Chen", taught(("HRM 500", "20263"), ("PJMT 510", "20263")), [mike], AS_WRITTEN)
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    ok = decide("Mike Shuo-Wei Chen", taught(("EE 536A", "20253"), ("EE 631", "20271")), [mike])
    assert (ok.status, ok.level) == (CONFIRMED, EXACT) and set(ok.course_ratings) == {"EE 536A"}


def test_an_exact_name_with_no_reviews_gets_no_rating():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")), [hit("T-ERIN", "Erin", "Exact", reviews=[])])
    assert (d.status, d.kind) == (REJECTED, NO_REVIEWS)
    assert d.evidence == "name matches (Erin Exact, USC main), 0 reviews"


def test_reviews_without_class_codes_prove_nothing():
    d = decide("Erin Exact", taught(("WRIT 150", "20271")),
               [hit("T-ERIN", "Erin", "Exact", reviews=[review(""), review(None), review("ENGGRAD")])])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    assert "none for a course or subject taught here" in d.evidence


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


# ─── safeguards (Rules; the user's call) ─────────────────────────────────────

def test_an_initial_match_needs_a_unique_initial_at_usc():
    page = hit("T-FENG", "Feng", "Qian", department="Engineering", reviews=[review("EE510")])
    course = taught(("EE 510", "20271"))
    assert decide("Feifei Qian", course, [page], initial_shared=True).kind == WEAK
    assert decide("Feifei Qian", course, [page], AS_WRITTEN, initial_shared=True).status == CONFIRMED
    unique = decide("Dave Unique", course, [hit("T-D", "David", "Unique", reviews=[review("EE510")])])
    assert unique.status == CONFIRMED and unique.evidence.startswith("name (first initial only) + USC main")


def test_subject_only_evidence_needs_agreeing_first_names():
    page = hit("T-D", "David", "Unique", reviews=[review("EE479")])
    assert decide("Dave Unique", taught(("EE 631", "20271")), [page]).kind == WEAK
    assert decide("Dave Unique", taught(("EE 631", "20271")), [page], AS_WRITTEN).status == CONFIRMED


def test_a_bare_number_needs_the_pages_subjects_to_fit():
    stranger = hit("T-J", "Jane", "Doe", department="English", reviews=[review("ENGL105"), review("308")])
    assert decide("Jane Doe", taught(("HIST 308", "20271")), [stranger]).kind == WEAK
    assert decide("Jane Doe", taught(("HIST 308", "20271")), [stranger], AS_WRITTEN).level == NUMBER
    mixed = hit("T-J", "Jane", "Doe", reviews=[review("HIST100"), review("308")])  # a subject she teaches
    assert decide("Jane Doe", taught(("HIST 308", "20271")), [mixed]).level == NUMBER


# ─── several pages ───────────────────────────────────────────────────────────

def test_two_pages_of_one_person_keep_the_most_rated():
    few = hit("T-FEW", "Mia", "Marshall", school=MARSHALL, reviews=[review("BUAD307")], n=3)
    many = hit("T-MANY", "Mia", "Marshall", school=MARSHALL, reviews=[review("BUAD307")] * 2, n=40)
    d = decide("Mia Marshall", taught(("BUAD 307", "20271")), [few, many])
    assert d.chosen["id"] == "T-MANY"
    assert d.evidence.endswith("2 pages passed, the strongest kept")


def test_duplicate_pages_under_a_surname_part_are_one_person():
    """Christelle Fischer-Bovet has two RMP pages, one as "Christelle Bovet" (Phase 2 sample, 2026-12-05)."""
    short = hit("T-SHORT", "Christelle", "Bovet", reviews=[review("HIST101")], n=4)
    full = hit("T-FULL", "Christelle", "Fischer-Bovet", reviews=[review("HIST101")], n=30)
    d = decide("Christelle Fischer-Bovet", taught(("HIST 101", "20271")), [short, full])
    assert (d.status, d.chosen["id"]) == (CONFIRMED, "T-FULL")


def test_a_near_miss_names_the_closest_page_first():
    """Celso Delgado Jr: his own page has 0 reviews; "Carlos Delgado" matches only by the first initial."""
    carlos = hit("T-C", "Carlos", "Delgado", reviews=[review("WRIT150")])
    own = hit("T-O", "Celso", "Delgado Jr.", reviews=[])
    d = decide("Celso Delgado Jr", taught(("OT 502", "20271")), [carlos, own])
    assert (d.kind, d.evidence) == (NO_REVIEWS, "name matches (Celso Delgado Jr., USC main), 0 reviews")


def test_the_strongest_evidence_wins_over_more_ratings():
    subject_only = hit("T-A", "Mia", "Marshall", reviews=[review("BUAD999")], n=90)
    exact = hit("T-B", "Mia", "Marshall", reviews=[review("BUAD307")], n=2)
    assert decide("Mia Marshall", taught(("BUAD 307", "20271")), [subject_only, exact]).chosen["id"] == "T-B"


def test_two_different_people_passing_equally_is_ambiguous():
    a = hit("T-A", "Jose", "Rodriguez", reviews=[review("AAN500")])
    b = hit("T-B", "Jose", "Goldstein", reviews=[review("AAN500")])
    d = decide("Jose L Rodriguez Goldstein", taught(("AAN 500", "20263")), [a, b])
    assert (d.status, d.kind) == (REJECTED, AMBIGUOUS)


def test_nobody_returned_is_not_found():
    d = decide("Nora Nobody", taught(("WRIT 150", "20271")), [])
    assert (d.status, d.kind) == (NOT_FOUND, NOT_FOUND)


def test_the_best_near_miss_explains_the_rejection():
    """A name+school match without proof is reported ahead of strangers RMP listed first."""
    stranger = hit("T-1", "Norah", "Nobel", reviews=None)
    exact = hit("T-2", "Nora", "Nobody", reviews=[review("HIST100")])
    d = decide("Nora Nobody", taught(("CHEM 105A", "20271")), [stranger, exact])
    assert (d.status, d.kind) == (REJECTED, NO_COURSE)
    assert d.evidence.startswith("name matches (Nora Nobody, USC main), 1 reviews, none for a course or subject")
    assert [c["result"] for c in d.checked] == [NAME_DIFFERS, NO_COURSE]


def test_duplicate_hits_are_read_once():
    d = decide("David Albertson", taught(("PHIL 317", "20271")), [albertson_page(), albertson_page()])
    assert len(d.checked) == 1


def test_needs_reviews_only_for_usc_name_matches():
    assert rmp_match.needs_reviews("David Albertson", hit("1", "David", "Albertson"))
    assert rmp_match.needs_reviews("Michael Chen", hit("1", "Mike", "Chen"))       # initial matches too
    assert not rmp_match.needs_reviews("David Arnay", hit("1", "David", "Albertson"))
    assert not rmp_match.needs_reviews("David Albertson", hit("1", "David", "Albertson", school=OTHER))


def test_the_school_list_is_main_then_seven_sub_schools():
    assert list(rmp_match.USC_SCHOOLS)[0] == MAIN_SCHOOL_ID
    assert len(rmp_match.SUB_SCHOOL_IDS) == 7 and MAIN_SCHOOL_ID not in rmp_match.SUB_SCHOOL_IDS
