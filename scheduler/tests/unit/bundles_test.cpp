// Unit tests for build_bundles (bundles.h): one course's options, on hand-made courses.
// No database.
//
// Phase 2 of the engine job (2026-12-04): plain and combined lectures are alternative
// formats, each with its own needs (bug 1), and an option's own sections never overlap
// (bug 1b). Partners still pair through the scraper's parent link; Phase 3 replaces that
// with link letters, and the parent tests with it.
#include <gtest/gtest.h>

#include <set>
#include <string>
#include <utility>
#include <vector>

#include "bundles.h"
#include "section.h"

namespace {

// A section with no meeting time (TBA): it never clashes with anything.
Section make(std::string type, std::string number, std::string parent = "",
             int registered = 0, int seats = 10,
             std::vector<std::string> days = {},
             std::string start = "", std::string end = "") {
    return Section(std::move(type), std::move(days), {std::move(start), std::move(end)},
                   /*location=*/"", registered, seats, /*instructor=*/"",
                   std::move(number), std::move(parent));
}

Section full(std::string type, std::string number, std::string parent = "") {
    return make(std::move(type), std::move(number), std::move(parent), 10, 10);
}

// A section that meets: days as the database gives them, e.g. "{Mon,Wed,Fri}".
Section timed(std::string type, std::string number, std::string days, std::string start,
              std::string end, std::string parent = "") {
    return make(std::move(type), std::move(number), std::move(parent), 0, 10,
                {std::move(days)}, std::move(start), std::move(end));
}

// Each option as its section numbers, in the order build_bundles gives them.
std::vector<std::vector<std::string>> numbers(const std::vector<std::vector<Section>>& options) {
    std::vector<std::vector<std::string>> out;
    for (const auto& option : options) {
        std::vector<std::string> nums;
        for (const auto& s : option) nums.push_back(s.get_section_number());
        out.push_back(nums);
    }
    return out;
}

using Options = std::vector<std::vector<std::string>>;
using NoOption = std::vector<std::pair<std::string, std::string>>;

TEST(BuildBundles, NoSectionsNoOptions) {
    EXPECT_TRUE(build_bundles({}, /*exclude_full=*/false).empty());
    EXPECT_TRUE(build_bundles({}, /*exclude_full=*/true).empty());
}

TEST(BuildBundles, LectureOnlyCourseHasOneOptionPerLecture) {
    const std::vector<Section> course = {make("Lecture", "1"), make("Lecture", "2"),
                                         make("Lecture", "3")};
    EXPECT_EQ(numbers(build_bundles(course, false)), (Options{{"1"}, {"2"}, {"3"}}));
}

TEST(BuildBundles, EachLectureTakesOneSectionOfEveryOtherType) {
    // Partners follow the lecture in type order (Discussion before Lab), and the first
    // partner type turns fastest.
    const std::vector<Section> course = {
        make("Lab", "L1"), make("Lab", "L2"), make("Lecture", "A"),
        make("Discussion", "D1"), make("Discussion", "D2")};
    EXPECT_EQ(numbers(build_bundles(course, false)),
              (Options{{"A", "D1", "L1"}, {"A", "D2", "L1"},
                       {"A", "D1", "L2"}, {"A", "D2", "L2"}}));
}

TEST(BuildBundles, OptionsComeInSectionNumberOrderWhateverOrderTheSectionsArrive) {
    const std::vector<Section> course = {
        make("Quiz", "30005"), make("Lecture", "30002"), make("Quiz", "30004"),
        make("Lecture", "30001")};
    EXPECT_EQ(numbers(build_bundles(course, false)),
              (Options{{"30001", "30004"}, {"30001", "30005"},
                       {"30002", "30004"}, {"30002", "30005"}}));
}

TEST(BuildBundles, ExcludeFullDropsFullSections) {
    const std::vector<Section> course = {
        make("Lecture", "open", "", 9, 10), make("Lecture", "full", "", 10, 10),
        make("Lecture", "no-seats", "", 0, 0),  // a 0-seat section counts as full
        make("Lab", "lab-open", "", 0, 10), make("Lab", "lab-full", "", 12, 10)};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(course, /*exclude_full=*/true, &report)),
              (Options{{"open", "lab-open"}}));
    EXPECT_EQ(report.anchors, 3u);
    EXPECT_EQ(report.full_anchors, 2u);
    EXPECT_EQ(build_bundles(course, /*exclude_full=*/false).size(), 3u * 2u);
}

// The single-parent rule, on AME 308's shape (CPP_FIXES_HANDOFF.md §3). Phase 3 replaces
// it with link letters, which also offer 28737 with 28936.
TEST(BuildBundles, PhaseTwoAPartnerWithAParentGoesOnlyWithThatLecture) {
    const std::vector<Section> ame308 = {
        make("Lecture", "28735"), make("Lecture", "28736"), make("Lecture", "28737"),
        make("Discussion", "28935", "28735"), make("Discussion", "28936", "28736")};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(ame308, false, &report)),
              (Options{{"28735", "28935"}, {"28736", "28936"}}));
    EXPECT_EQ(report.no_option, (NoOption{{"28737", "no Discussion"}}));
}

TEST(BuildBundles, APartnerWithNoParentGoesWithEveryLecture) {
    const std::vector<Section> course = {make("Lecture", "A"), make("Lecture", "B"),
                                         make("Quiz", "Q")};
    EXPECT_EQ(numbers(build_bundles(course, false)), (Options{{"A", "Q"}, {"B", "Q"}}));
}

// BISC 220's shape with exclude-full on: every lab is full, so the lecture has no option.
// (The old code also read the first section of the emptied group here, for a log line:
// sanitizer builds crashed on BISC 220, BUAD 307 and PHYS 135A.)
TEST(BuildBundles, AFullPartnerTypeLeavesTheLectureWithNoOption) {
    const std::vector<Section> course = {
        make("Lecture", "13011"), make("Lab", "13120", "", 16, 16), make("Lab", "13121", "", 16, 16),
        make("Quiz", "13010")};
    BundleReport report;
    EXPECT_TRUE(build_bundles(course, /*exclude_full=*/true, &report).empty());
    EXPECT_EQ(report.no_option, (NoOption{{"13011", "no Lab"}}));
    EXPECT_EQ(report.options, 0u);
}

TEST(BuildBundles, EveryLectureFullHasNoOptions) {
    const std::vector<Section> course = {make("Lecture", "A", "", 5, 5),
                                         make("Discussion", "D", "", 0, 5)};
    BundleReport report;
    EXPECT_TRUE(build_bundles(course, /*exclude_full=*/true, &report).empty());
    EXPECT_EQ(report.full_anchors, 1u);
    EXPECT_TRUE(report.no_option.empty());
}

TEST(BuildBundles, ACourseWithNoLectureAnchorsOnItsFirstType) {
    // "A course with no lecture-like section keeps today's fallback" (§4.1 rule 1).
    const std::vector<Section> course = {make("Quiz", "Q1"), make("Lab", "L1"),
                                         make("Lab", "L2")};
    EXPECT_EQ(numbers(build_bundles(course, false)), (Options{{"L1", "Q1"}, {"L2", "Q1"}}));
}

/* ── bug 1: combined sections are a format, not an extra type ─────────────────────── */

// BUAD 307's shape: lettered lectures with their own discussions, and Chen's two
// Lecture/Discussion sections, each the lecture and its discussion in one.
std::vector<Section> buad307(bool chen_full) {
    return {make("Lecture", "14800"),
            make("Discussion", "14802", "14800"), make("Discussion", "14804", "14800"),
            make("Lecture", "14836"), make("Discussion", "14842", "14836"),
            chen_full ? full("Lecture/Discussion", "14851") : make("Lecture/Discussion", "14851"),
            chen_full ? full("Lecture/Discussion", "14852") : make("Lecture/Discussion", "14852")};
}

TEST(BuildBundles, PlainAndCombinedLecturesAreAlternatives) {
    EXPECT_EQ(numbers(build_bundles(buad307(false), false)),
              (Options{{"14800", "14802"}, {"14800", "14804"}, {"14836", "14842"},
                       {"14851"}, {"14852"}}));
}

TEST(BuildBundles, AllCombinedSectionsFullStillOffersThePlainLectures) {
    // Live on 2026-12-04: Chen's two sections were full, and BUAD 307 offered nothing.
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(buad307(true), /*exclude_full=*/true, &report)),
              (Options{{"14800", "14802"}, {"14800", "14804"}, {"14836", "14842"}}));
    EXPECT_EQ(report.anchors, 4u);
    EXPECT_EQ(report.full_anchors, 2u);
    EXPECT_TRUE(report.no_option.empty());
}

// CORE 103's and CHEM 115B's shape: a combined format still needs the types it doesn't
// contain.
TEST(BuildBundles, ACombinedFormatStillNeedsItsLabAndQuiz) {
    const std::vector<Section> course = {
        make("Lecture/Discussion", "17334"), make("Quiz", "17336"),
        make("Lab", "17340", "", 15, 15), make("Lab", "17344")};
    EXPECT_EQ(numbers(build_bundles(course, false)),
              (Options{{"17334", "17340", "17336"}, {"17334", "17344", "17336"}}));
    EXPECT_EQ(numbers(build_bundles(course, true)), (Options{{"17334", "17344", "17336"}}));

    const std::vector<Section> labs_full = {
        make("Lecture/Discussion", "17334"), make("Quiz", "17336"), full("Lab", "17340")};
    BundleReport report;
    EXPECT_TRUE(build_bundles(labs_full, true, &report).empty());
    EXPECT_EQ(report.no_option, (NoOption{{"17334", "no Lab"}}));
}

TEST(BuildBundles, APlainLectureNeedsTheTypesACombinedOneContains) {
    // CORE 103: the plain lecture needs a discussion and a lab, the combined one a lab.
    const std::vector<Section> course = {
        make("Lecture", "63513"), make("Discussion", "63514", "63513"),
        make("Lecture/Discussion", "63520"), make("Lab", "63523")};
    EXPECT_EQ(numbers(build_bundles(course, false)),
              (Options{{"63513", "63514", "63523"}, {"63520", "63523"}}));
}

TEST(FormatNeeds, EachLectureFormatNeedsWhatItDoesNotContain) {
    EXPECT_EQ(format_needs({"Discussion", "Lab", "Lecture", "Lecture/Discussion"}),
              (FormatNeeds{{"Lecture", {"Discussion", "Lab"}},
                           {"Lecture/Discussion", {"Lab"}}}));
    EXPECT_EQ(format_needs({"Lab", "Lecture/Lab", "Quiz"}),
              (FormatNeeds{{"Lecture/Lab", {"Quiz"}}}));
    EXPECT_EQ(format_needs({"Lecture"}), (FormatNeeds{{"Lecture", {}}}));
    // EE 448 has a "Lab Required" type too: it's just another type to take.
    EXPECT_EQ(format_needs({"Lab", "Lab Required", "Lecture"}),
              (FormatNeeds{{"Lecture", {"Lab", "Lab Required"}}}));
}

TEST(FormatNeeds, ACourseWithNoLectureAnchorsOnItsFirstType) {
    EXPECT_EQ(format_needs({"Lab", "Quiz"}), (FormatNeeds{{"Lab", {"Quiz"}}}));
    EXPECT_EQ(format_needs({"Lab"}), (FormatNeeds{{"Lab", {}}}));
    EXPECT_TRUE(format_needs({}).empty());
}

TEST(OptionIsComplete, OneSectionOfEachNeededTypeAndNothingElse) {
    const FormatNeeds needs = format_needs({"Discussion", "Lecture", "Lecture/Discussion"});
    EXPECT_TRUE(option_is_complete({make("Lecture", "1"), make("Discussion", "2")}, needs));
    EXPECT_TRUE(option_is_complete({make("Lecture/Discussion", "3")}, needs));
    // A lecture without its discussion.
    EXPECT_FALSE(option_is_complete({make("Lecture", "1")}, needs));
    // Bug 1's old options: a lecture, a discussion, and a combined section on top.
    EXPECT_FALSE(option_is_complete(
        {make("Lecture", "1"), make("Discussion", "2"), make("Lecture/Discussion", "3")}, needs));
    // Two discussions instead of one.
    EXPECT_FALSE(option_is_complete(
        {make("Lecture", "1"), make("Discussion", "2"), make("Discussion", "4")}, needs));
    // Not anchored on a format.
    EXPECT_FALSE(option_is_complete({make("Discussion", "2"), make("Lecture", "1")}, needs));
    EXPECT_FALSE(option_is_complete({}, needs));
}

TEST(DescribeBundles, OneLinePerCourse) {
    BundleReport report;
    build_bundles({make("Lecture", "28735"), make("Discussion", "28935", "28735"),
                   full("Lecture", "28736"), make("Lecture", "28737"),
                   make("Discussion", "28936", "28736")},
                  /*exclude_full=*/true, &report);
    EXPECT_EQ(describe_bundles("AME 308", report),
              "[Bundles] AME 308: 1 option from 3 lectures (1 full); "
              "no option for 28737 (no Discussion)");

    EXPECT_EQ(describe_bundles("BUAD 307", BundleReport{20, 6, 0, {}}),
              "[Bundles] BUAD 307: 20 options from 6 lectures");
    EXPECT_EQ(describe_bundles("CHEM 105A", BundleReport{46, 2, 0, {}, 6}),
              "[Bundles] CHEM 105A: 46 options from 2 lectures; 6 clashing combinations dropped");
    EXPECT_EQ(describe_bundles("AME 441B", BundleReport{0, 1, 0, {{"28817", "every combination clashes"}}, 1}),
              "[Bundles] AME 441B: 0 options from 1 lecture; "
              "no option for 28817 (every combination clashes); 1 clashing combination dropped");
}

/* ── bug 1b: an option's own sections never overlap ────────────────────────────────── */

// CHEM 105A: Moon's lecture meets MWF 1:00-1:50 pm. Labs 17232 (Wed) and 17241 (Fri) start
// at 1:00 pm and run three hours, so a student can't take either with it.
TEST(BuildBundles, ALabOverlappingItsLectureIsDropped) {
    const std::vector<Section> course = {
        timed("Lecture", "17219", "{Mon,Wed,Fri}", "1:00 pm", "1:50 pm"),
        make("Quiz", "17221"),
        timed("Lab", "17230", "{Tue}", "1:00 pm", "3:50 pm"),
        timed("Lab", "17232", "{Wed}", "1:00 pm", "3:50 pm"),
        timed("Lab", "17241", "{Fri}", "1:00 pm", "3:50 pm")};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(course, false, &report)),
              (Options{{"17219", "17230", "17221"}}));
    EXPECT_EQ(report.clashing, 2u);
    EXPECT_TRUE(report.no_option.empty());
}

TEST(BuildBundles, ATbaTimeNeverClashes) {
    const std::vector<Section> course = {
        timed("Lecture", "63513", "{Tue,Thu}", "2:00 pm", "3:20 pm"),
        make("Lab", "63524"),                                   // no days, no times
        timed("Lab", "63525", "{Tue}", "TBA", "TBA"),           // a day, but no time
        timed("Lab", "63526", "{Tue}", "", "")};
    EXPECT_EQ(numbers(build_bundles(course, false)),
              (Options{{"63513", "63524"}, {"63513", "63525"}, {"63513", "63526"}}));
}

// CHEM 322B: discussion 17434 (Tue 12:00-12:50 pm) overlaps lab 17440 (Tue 9:30 am-
// 12:20 pm). Neither overlaps the lecture; they still can't be in one option.
TEST(BuildBundles, TwoPartnersThatOverlapEachOtherAreDropped) {
    const std::vector<Section> course = {
        timed("Lecture", "17430", "{Mon,Wed,Fri}", "10:00 am", "10:50 am"),
        timed("Discussion", "17434", "{Tue}", "12:00 pm", "12:50 pm"),
        timed("Discussion", "17436", "{Tue}", "1:00 pm", "1:50 pm"),
        timed("Lab", "17440", "{Tue}", "9:30 am", "12:20 pm"),
        timed("Lab", "17443", "{Thu}", "9:30 am", "12:20 pm"),
        timed("Quiz", "17438", "{Wed}", "3:30 pm", "4:50 pm")};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(course, false, &report)),
              (Options{{"17430", "17436", "17440", "17438"},
                       {"17430", "17434", "17443", "17438"},
                       {"17430", "17436", "17443", "17438"}}));
    EXPECT_EQ(report.clashing, 1u);
}

// AME 441B: its only lab (Mon 10:00 am-12:50 pm) overlaps its only lecture (Mon 12:00-
// 1:50 pm). The course has no option, by the user's call (2026-12-04): no special case.
TEST(BuildBundles, EveryCombinationClashingLeavesTheLectureWithNoOption) {
    const std::vector<Section> course = {
        timed("Lecture", "28817", "{Mon}", "12:00 pm", "1:50 pm"),
        timed("Lab", "28818", "{Mon}", "10:00 am", "12:50 pm", "28817")};
    BundleReport report;
    EXPECT_TRUE(build_bundles(course, false, &report).empty());
    EXPECT_EQ(report.no_option, (NoOption{{"28817", "every combination clashes"}}));
    EXPECT_EQ(report.clashing, 1u);
}

TEST(BuildBundles, BackToBackSectionsDontClash) {
    const std::vector<Section> course = {
        timed("Lecture", "1", "{Mon}", "9:00 am", "9:50 am"),
        timed("Discussion", "2", "{Mon}", "9:50 am", "10:40 am"),
        timed("Discussion", "3", "{Mon}", "9:30 am", "10:20 am")};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(course, false, &report)), (Options{{"1", "2"}}));
    EXPECT_EQ(report.clashing, 1u);
}

}  // namespace
