// Unit tests for build_bundles (bundles.h): one course's options, on hand-made courses.
// No database.
//
// Phase 1 extracted today's rules unchanged, so these pin today's behaviour where it is
// right. Phase 2 (combined formats, clashes inside an option) and Phase 3 (link letters
// instead of a single parent) change the rules, and the parent-pairing tests with them.
#include <gtest/gtest.h>

#include <sstream>
#include <string>
#include <vector>

#include "bundles.h"
#include "section.h"

namespace {

Section make(std::string type, std::string number, std::string parent = "",
             int registered = 0, int seats = 10,
             std::vector<std::string> days = {"Mon"},
             std::string start = "9:00 am", std::string end = "9:50 am") {
    return Section(std::move(type), std::move(days), {std::move(start), std::move(end)},
                   /*location=*/"", registered, seats, /*instructor=*/"",
                   std::move(number), std::move(parent));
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

TEST(BuildBundles, ExcludeFullDropsFullSections) {
    const std::vector<Section> course = {
        make("Lecture", "open", "", 9, 10), make("Lecture", "full", "", 10, 10),
        make("Lecture", "no-seats", "", 0, 0),  // a 0-seat section counts as full
        make("Lab", "lab-open", "", 0, 10), make("Lab", "lab-full", "", 12, 10)};
    EXPECT_EQ(numbers(build_bundles(course, /*exclude_full=*/true)),
              (Options{{"open", "lab-open"}}));
    EXPECT_EQ(build_bundles(course, /*exclude_full=*/false).size(), 3u * 2u);
}

// Today's single-parent rule, on AME 308's shape (CPP_FIXES_HANDOFF.md §3). Phase 3 replaces
// it with link letters, which also offer 28737 with 28936.
TEST(BuildBundles, TodayAPartnerWithAParentGoesOnlyWithThatLecture) {
    const std::vector<Section> ame308 = {
        make("Lecture", "28735"), make("Lecture", "28736"), make("Lecture", "28737"),
        make("Discussion", "28935", "28735"), make("Discussion", "28936", "28736")};
    std::ostringstream log;
    EXPECT_EQ(numbers(build_bundles(ame308, false, &log)),
              (Options{{"28735", "28935"}, {"28736", "28936"}}));
    EXPECT_NE(log.str().find("anchor 28737 discarded"), std::string::npos) << log.str();
}

TEST(BuildBundles, APartnerWithNoParentGoesWithEveryLecture) {
    const std::vector<Section> course = {make("Lecture", "A"), make("Lecture", "B"),
                                         make("Quiz", "Q")};
    EXPECT_EQ(numbers(build_bundles(course, false)), (Options{{"A", "Q"}, {"B", "Q"}}));
}

// The emptied-group guard (ub-empty-group). Exclude-full empties the Lab type, and the
// lecture is discarded. The old code read the first section of the emptied group to name
// its type for a log line: sanitizer builds crashed there (BISC 220, PHYS 135A).
TEST(BuildBundles, AFullPartnerTypeDiscardsTheLectureWithoutReadingTheEmptiedGroup) {
    const std::vector<Section> course = {
        make("Lecture", "13011"), make("Lab", "13120", "", 16, 16), make("Lab", "13121", "", 16, 16),
        make("Quiz", "13010")};
    std::ostringstream log;
    EXPECT_TRUE(build_bundles(course, /*exclude_full=*/true, &log).empty());
    EXPECT_NE(log.str().find("partner-type Lab   before 0   after 0"), std::string::npos)
        << log.str();
    EXPECT_NE(log.str().find("anchor 13011 discarded"), std::string::npos) << log.str();
}

TEST(BuildBundles, EveryLectureFullHasNoOptions) {
    const std::vector<Section> course = {make("Lecture", "A", "", 5, 5),
                                         make("Discussion", "D", "", 0, 5)};
    EXPECT_TRUE(build_bundles(course, /*exclude_full=*/true).empty());
}

TEST(BuildBundles, ACourseWithNoLectureAnchorsOnItsFirstType) {
    // Kept in the Phase 2 rules: "a course with no lecture-like section keeps today's
    // fallback".
    const std::vector<Section> course = {make("Quiz", "Q1"), make("Lab", "L1"),
                                         make("Lab", "L2")};
    EXPECT_EQ(numbers(build_bundles(course, false)), (Options{{"L1", "Q1"}, {"L2", "Q1"}}));
}

}  // namespace
