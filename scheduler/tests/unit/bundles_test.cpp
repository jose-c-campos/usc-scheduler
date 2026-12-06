// Unit tests for build_bundles (bundles.h): one course's options, on hand-made courses.
// No database.
//
// The rules come from the engine job (2026-12-04): plain and combined lectures are
// alternative formats, each with its own needs (bug 1, Phase 2); an option's own sections
// never overlap (bug 1b, Phase 2); partners pair by USC's link letters (bug 2, Phase 3).
// The link-letter tests follow the worked examples the user confirmed against USC's class
// pages, with their real section numbers: sticky vs shared quizzes, CSCI 457's two groups,
// and the rest.
#include <gtest/gtest.h>

#include <set>
#include <string>
#include <utility>
#include <vector>

#include "bundles.h"
#include "section.h"

namespace {

// A section with no meeting time (TBA): it never clashes with anything.
// `letter` is the section's link letter, "" for none.
Section make(std::string type, std::string number, std::string letter = "",
             int registered = 0, int seats = 10,
             std::vector<std::string> days = {},
             std::string start = "", std::string end = "") {
    return Section(std::move(type), std::move(days), {std::move(start), std::move(end)},
                   /*location=*/"", registered, seats, /*instructors=*/{},
                   std::move(number), std::move(letter));
}

Section full(std::string type, std::string number, std::string letter = "") {
    return make(std::move(type), std::move(number), std::move(letter), 10, 10);
}

// A section that meets: days as the database gives them, e.g. "{Mon,Wed,Fri}".
Section timed(std::string type, std::string number, std::string days, std::string start,
              std::string end, std::string letter = "") {
    return make(std::move(type), std::move(number), std::move(letter), 0, 10,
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

// Most courses have no letters at all: one group, and everything pairs.
TEST(BuildBundles, WithNoLettersEveryPartnerGoesWithEveryLecture) {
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
    return {make("Lecture", "14800", "J"),
            make("Discussion", "14802", "J"), make("Discussion", "14804", "J"),
            make("Lecture", "14836", "M"), make("Discussion", "14842", "M"),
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
    // Lecture 63513 (A) reaches the no-letter lab by fallback: its own group has no lab,
    // and the no-letter group isn't free, since combined 63520 is in it.
    const std::vector<Section> course = {
        make("Lecture", "63513", "A"), make("Discussion", "63514", "A"),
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
    build_bundles({make("Lecture", "28735", "A"), make("Discussion", "28935", "A"),
                   full("Lecture", "28736", "B"), make("Lecture", "28737", "B"),
                   full("Discussion", "28936", "B")},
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
    EXPECT_EQ(describe_bundles("X 1", BundleReport{2, 3, 0, {}, 0, 2}),
              "[Bundles] X 1: 2 options from 3 lectures; 2 combinations mixing letter groups dropped");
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
        timed("Lecture", "28817", "{Mon}", "12:00 pm", "1:50 pm", "U"),
        timed("Lab", "28818", "{Mon}", "10:00 am", "12:50 pm", "U")};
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

/* ── bug 2: partners pair by link letter ────────────────────────────────────────────── */
// "Pairing structures" (the user, 2026-12-04): on USC's class page a discussion, lab or
// quiz listed under one lecture is sticky; one listed after all the lectures is shared.
// The page doesn't show letters; the data does (bundle_key).

// 1. CHEM 105A: each quiz carries its own lecture's letter, so it's sticky. The labs have
//    no letter, and no lecture is without one, so they're shared.
std::vector<Section> chem105a(bool quiz_a_full) {
    return {make("Lecture", "17218", "A"), make("Lecture", "17219", "B"),
            quiz_a_full ? full("Quiz", "17220", "A") : make("Quiz", "17220", "A"),
            make("Quiz", "17221", "B"), make("Lab", "17230"), make("Lab", "17231")};
}

TEST(LinkLetters, LetteredQuizzesAreStickyAndNoLetterLabsAreShared) {
    EXPECT_EQ(numbers(build_bundles(chem105a(false), false)),
              (Options{{"17218", "17230", "17220"}, {"17218", "17231", "17220"},
                       {"17219", "17230", "17221"}, {"17219", "17231", "17221"}}));
}

// The rule is decided before full sections are hidden: with quiz A full, lecture A has no
// option. It must not fall back to quiz B.
TEST(LinkLetters, AFullOwnGroupQuizNeverFallsBackToTheOtherGroupsQuiz) {
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(chem105a(true), /*exclude_full=*/true, &report)),
              (Options{{"17219", "17230", "17221"}, {"17219", "17231", "17221"}}));
    EXPECT_EQ(report.no_option, (NoOption{{"17218", "no Quiz"}}));
}

// 2. TAC 115: every Lecture/Lab and both quizzes carry the course's one letter, A, so the
//    quizzes are shared. 31809 has no letter and no quiz of its own: it takes either.
TEST(LinkLetters, QuizzesWithTheCoursesOneLetterAreShared) {
    const std::vector<Section> tac115 = {
        make("Lecture/Lab", "31805", "A"), make("Lecture/Lab", "31806", "A"),
        make("Lecture/Lab", "31809"), make("Quiz", "31889", "A"), make("Quiz", "31991", "A")};
    EXPECT_EQ(numbers(build_bundles(tac115, false)),
              (Options{{"31805", "31889"}, {"31805", "31991"}, {"31806", "31889"},
                       {"31806", "31991"}, {"31809", "31889"}, {"31809", "31991"}}));
}

// 3. CSCI 170: all A. Any lecture, any discussion, the quiz.
TEST(LinkLetters, OneLetterForEverySectionPairsEverything) {
    const std::vector<Section> csci170 = {
        make("Lecture", "30108", "A"), make("Lecture", "30295", "A"),
        make("Discussion", "30373", "A"), make("Discussion", "30374", "A"),
        make("Quiz", "30343", "A")};
    EXPECT_EQ(numbers(build_bundles(csci170, false)),
              (Options{{"30108", "30373", "30343"}, {"30108", "30374", "30343"},
                       {"30295", "30373", "30343"}, {"30295", "30374", "30343"}}));
}

// 4. AME 308: Staelens's discussion 28936 (B) serves both B lectures. The parent link
//    tied it to 28736 alone, so 28737 was never offered, and with 28736 full a student
//    who wanted Staelens saw nothing.
TEST(LinkLetters, ADiscussionIsSharedByEveryLectureOfItsLetter) {
    const std::vector<Section> ame308 = {
        make("Lecture", "28735", "A"), make("Discussion", "28935", "A"),
        full("Lecture", "28736", "B"), make("Lecture", "28737", "B"),
        make("Discussion", "28936", "B")};
    EXPECT_EQ(numbers(build_bundles(ame308, false)),
              (Options{{"28735", "28935"}, {"28736", "28936"}, {"28737", "28936"}}));
    EXPECT_EQ(numbers(build_bundles(ame308, /*exclude_full=*/true)),
              (Options{{"28735", "28935"}, {"28737", "28936"}}));
}

// 5. CSCI 457: two sticky groups. The no-letter lectures take the no-letter discussion
//    and quiz; the D lecture takes the D ones. No option crosses groups.
TEST(LinkLetters, TwoNestedGroupsAreEachSticky) {
    const std::vector<Section> csci457 = {
        make("Lecture", "30478"), make("Lecture", "30591"), make("Discussion", "30593"),
        make("Quiz", "30997"), make("Lecture", "30595", "D"), make("Discussion", "30594", "D"),
        make("Quiz", "30990", "D")};
    EXPECT_EQ(numbers(build_bundles(csci457, false)),
              (Options{{"30478", "30593", "30997"}, {"30591", "30593", "30997"},
                       {"30595", "30594", "30990"}}));
}

// 6. ACCT 371: no-letter lecture 14040 has no discussion in its group, and the course's
//    only discussion is lettered A. It falls back to it (104 = 52 + 52).
TEST(LinkLetters, ALectureWithNothingOfATypeInItsGroupTakesAnySectionOfIt) {
    const std::vector<Section> acct371 = {
        make("Lecture", "14040"), make("Lecture", "14041", "A"), make("Discussion", "14044", "A")};
    EXPECT_EQ(numbers(build_bundles(acct371, false)),
              (Options{{"14040", "14044"}, {"14041", "14044"}}));
}

// 7. PHYS 135A: fallback both ways. The no-letter lectures take discussion 50341 (A); the
//    A lecture takes the no-letter labs (that group has lectures, so it isn't free).
TEST(LinkLetters, FallbackWorksInBothDirections) {
    const std::vector<Section> phys135a = {
        make("Lecture", "50340", "A"), make("Discussion", "50341", "A"),
        make("Lecture", "50342"), make("Lecture", "50343"),
        make("Lab", "50344"), make("Lab", "50345")};
    EXPECT_EQ(numbers(build_bundles(phys135a, false)),
              (Options{{"50340", "50341", "50344"}, {"50340", "50341", "50345"},
                       {"50342", "50341", "50344"}, {"50342", "50341", "50345"},
                       {"50343", "50341", "50344"}, {"50343", "50341", "50345"}}));
}

// 8. COLT 102: every discussion is T and no lecture is: an orphan letter, free for all.
TEST(LinkLetters, AnOrphanLetterIsSharedByEveryLecture) {
    const std::vector<Section> colt102 = {
        make("Lecture", "22000"), make("Discussion", "22001", "T"),
        make("Discussion", "22002", "T")};
    EXPECT_EQ(numbers(build_bundles(colt102, false)),
              (Options{{"22000", "22001"}, {"22000", "22002"}}));
}

// 9. CE 108: the lecture's own (no-letter) lab, plus the orphan A lab (42 = 12 + 30).
TEST(LinkLetters, ALectureTakesItsOwnGroupAndFreeGroupsTogether) {
    const std::vector<Section> ce108 = {
        make("Lecture", "29608"), make("Lab", "29604", "A"), make("Lab", "29606")};
    EXPECT_EQ(numbers(build_bundles(ce108, false)),
              (Options{{"29608", "29604"}, {"29608", "29606"}}));
}

// 10. EE 510: discussion S is free (no S lecture); D is the D lecture's own.
TEST(LinkLetters, AFreeGroupSitsBesideAStickyOne) {
    const std::vector<Section> ee510 = {
        make("Lecture", "30552"), make("Discussion", "30554", "S"),
        make("Lecture", "30556", "D"), make("Discussion", "30558", "D")};
    EXPECT_EQ(numbers(build_bundles(ee510, false)),
              (Options{{"30552", "30554"}, {"30556", "30554"}, {"30556", "30558"}}));
}

// A full lecture still owns its group: with EE 510's D lecture full, the D discussion
// doesn't become free for the no-letter lecture.
TEST(LinkLetters, AFullLectureStillOwnsItsGroup) {
    const std::vector<Section> ee510 = {
        make("Lecture", "30552"), make("Discussion", "30554", "S"),
        full("Lecture", "30556", "D"), make("Discussion", "30558", "D")};
    EXPECT_EQ(numbers(build_bundles(ee510, /*exclude_full=*/true)), (Options{{"30552", "30554"}}));
}

// The guard (§4.1 rule 3): partners a lecture takes by fallback all come from one group.
// No course needed it on 2026-12-04 (engine_checks.sql block 2b); this one is made up.
TEST(LinkLetters, FallbackPartnersComeFromOneGroup) {
    const std::vector<Section> course = {
        make("Lecture", "A1", "A"), make("Discussion", "DA", "A"), make("Quiz", "QA", "A"),
        make("Lecture", "B1", "B"), make("Discussion", "DB", "B"), make("Quiz", "QB", "B"),
        make("Lecture", "N1")};
    BundleReport report;
    EXPECT_EQ(numbers(build_bundles(course, false, &report)),
              (Options{{"A1", "DA", "QA"}, {"B1", "DB", "QB"},
                       {"N1", "DA", "QA"}, {"N1", "DB", "QB"}}));
    EXPECT_EQ(report.mixed_groups, 2u);
}

}  // namespace
