// bundles.h
// One course's options ("bundles"): one format section, usually a lecture, plus one
// section of each other type that format needs, such as a discussion, a lab or a quiz.
//
// Pure: no database. ScheduleGenerator::prepare_spot_options reads a course's sections
// and calls build_bundles, and the unit tests call it on hand-made courses
// (scheduler/tests/unit/bundles_test.cpp).
#pragma once

#include "section.h"
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

// True for a type that is a format of its own, a lecture: plain ("Lecture") or combined
// with a discussion or a lab ("Lecture/Discussion", "Lecture/Lab"). A course's lecture-like
// sections are alternatives: an option holds exactly one of them, its anchor.
bool is_lecture_like(const std::string& type);

// What each format of one course needs: for each type an option can be anchored on, the
// other types it holds one section of, in alphabetical order. From every type the course
// has, full sections included, so hiding full sections never changes it.
// - The anchors are the lecture-like types. Each needs every type that isn't lecture-like,
//   minus the types its own format contains (its type split on '/'): a Lecture/Discussion
//   needs no Discussion, but still needs a Lab or a Quiz if the course has them.
// - A course with no lecture-like type anchors on its first type, alphabetically, which
//   needs every other type. (No course had one on 2026-12-04.)
using FormatNeeds = std::map<std::string, std::vector<std::string>>;
FormatNeeds format_needs(const std::set<std::string>& course_types);

// True when `option` (its anchor first, as build_bundles gives it) is anchored on one of
// the course's formats and holds exactly one section of each type that format needs.
bool option_is_complete(const std::vector<Section>& option, const FormatNeeds& needs);

// What build_bundles did with one course, for its one log line.
struct BundleReport {
    size_t options = 0;       // options built
    size_t anchors = 0;       // sections of a format type (lectures), full ones included
    size_t full_anchors = 0;  // anchors hidden because they're full (exclude-full)
    // Anchors left with no option, each with why: "no Discussion" when no section of a
    // needed type pairs with it, or "every combination clashes" (or "mixes letter
    // groups", the guard in rule 2 below).
    std::vector<std::pair<std::string, std::string>> no_option;
    size_t clashing = 0;      // combinations dropped because two of their sections overlap
    size_t mixed_groups = 0;  // dropped because their fallback partners mix letter groups
};

// The course's log line, e.g.
// "[Bundles] AME 308: 1 option from 3 lectures (1 full); no option for 28737 (no Discussion)"
// "[Bundles] CHEM 105A: 46 options from 2 lectures; 6 clashing combinations dropped"
std::string describe_bundles(const std::string& course, const BundleReport& report);

// Every option of one course, from all of its sections. Each option lists its anchor
// first, then one partner per needed type, in type order.
// 1. Anchors: every section of a format type (format_needs). Plain and combined lectures
//    are alternatives.
// 2. Partners, by USC's link letters (Section::get_link_letter). Each section belongs to
//    a group: its letter, or "no letter". A group with an anchor in it is nested under
//    its anchors (sticky); any other group is free, shared by every anchor: an orphan
//    letter, or the no-letter group when every lecture has a letter. For each type the
//    anchor's format needs:
//    - tier 1: the sections of that type in the anchor's own group or a free group;
//    - tier 2, only if tier 1 has none: every section of that type (e.g. a no-letter
//      lecture whose course has one discussion, lettered).
//    The tiers are decided from all sections, full ones included: a full partner in the
//    anchor's own group never sends it to another group's, and a full lecture still
//    owns its group. Partners taken from tier 2 must all come from one group.
// 3. With exclude_full, full anchors and full partners are left out.
// 4. Each anchor with one partner of each needed type, in every combination. An anchor
//    left with nothing of a needed type has no option.
// 5. No clashes inside an option: a combination where two sections meet on a common day
//    at overlapping times is dropped (sections_conflict, the rule used between courses;
//    TBA times never clash).
// The worked examples (CHEM 105A's sticky quizzes, TAC 115's and CSCI 170's shared ones,
// CSCI 457's two groups, ...) are unit tests in scheduler/tests/unit/bundles_test.cpp.
// Sections are taken in section-number order, so the options come out in the same order
// whatever order the database returns them in; the first partner type turns fastest.
//
// If `report` is given, it's filled in for the course's log line (describe_bundles).
std::vector<std::vector<Section>> build_bundles(const std::vector<Section>& sections,
                                                bool exclude_full,
                                                BundleReport* report = nullptr);
