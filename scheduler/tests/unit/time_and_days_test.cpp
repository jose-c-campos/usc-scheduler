// Unit tests for the engine's time and day helpers. No database.
//
// These pin behaviour that is correct today and that the bundle rules depend on
// (an option's sections may not overlap, and TBA times never clash).
#include <gtest/gtest.h>

#include "section.h"
#include "time_utils.h"

namespace {

Section make_section(std::vector<std::string> days, std::string start, std::string end) {
    return Section("Lecture", std::move(days), {std::move(start), std::move(end)},
                   /*location=*/"", /*num_registered=*/0, /*num_seats=*/10);
}

TEST(TimeUtils, ParsesTwelveHourTimes) {
    EXPECT_DOUBLE_EQ(TimeUtils::get_hour_from_time_string("9:30 am"), 9.5);
    EXPECT_DOUBLE_EQ(TimeUtils::get_hour_from_time_string("2:00 pm"), 14.0);
    EXPECT_DOUBLE_EQ(TimeUtils::get_hour_from_time_string("12:00 pm"), 12.0);  // noon
    EXPECT_DOUBLE_EQ(TimeUtils::get_hour_from_time_string("12:30 am"), 0.5);   // after midnight
}

TEST(TimeUtils, TbaAndMalformedTimesAreInvalid) {
    EXPECT_LT(TimeUtils::get_hour_from_time_string(""), 0);
    EXPECT_LT(TimeUtils::get_hour_from_time_string("TBA"), 0);
    EXPECT_LT(TimeUtils::get_hour_from_time_string("noon"), 0);
}

TEST(TimeUtils, OverlapIsStrictAtTheEdges) {
    // Back-to-back classes don't clash.
    EXPECT_FALSE(TimeUtils::times_overlap("9:00 am", "9:50 am", "9:50 am", "10:40 am"));
    // BISC 220: lecture Tue/Thu 2:00-3:20 pm vs lab Tue 2:00-4:50 pm.
    EXPECT_TRUE(TimeUtils::times_overlap("2:00 pm", "3:20 pm", "2:00 pm", "4:50 pm"));
    EXPECT_TRUE(TimeUtils::times_overlap("1:00 pm", "1:50 pm", "1:00 pm", "3:50 pm"));
    // A TBA time never clashes.
    EXPECT_FALSE(TimeUtils::times_overlap("", "", "1:00 pm", "3:50 pm"));
}

TEST(Section, DayBitsFromCleanDayNames) {
    EXPECT_EQ(make_section({"Mon", "Wed"}, "1:00 pm", "1:50 pm").get_day_bits(), 0x01 | 0x04);
    EXPECT_EQ(make_section({"Tue", "Thu"}, "1:00 pm", "1:50 pm").get_day_bits(), 0x02 | 0x08);
    EXPECT_EQ(make_section({}, "", "").get_day_bits(), 0);
}

TEST(Section, DayBitsFromPostgresArrayText) {
    // Postgres's text form of days_of_week, which database.cpp handed over until Phase 1C.
    EXPECT_EQ(make_section({"{Mon,Wed,Fri}"}, "9:00 am", "9:50 am").get_day_bits(), 0x01 | 0x04 | 0x10);
}

// Each day once (the sprint's Phase 1C). The raw "{Mon,Wed}" token used to stay next to the
// parsed days, and the JSON read "{Mon,Wed}, Mon, Wed".
TEST(Section, DaysAreKeptOnceEach) {
    using Days = std::vector<std::string>;
    EXPECT_EQ(make_section({"{Mon,Wed,Fri}"}, "9:00 am", "9:50 am").get_meeting_days(), (Days{"Mon", "Wed", "Fri"}));
    EXPECT_EQ(make_section({"Mon,Wed"}, "9:00 am", "9:50 am").get_meeting_days(), (Days{"Mon", "Wed"}));  // the query's list
    EXPECT_EQ(make_section({"Tue", " Thu "}, "9:00 am", "9:50 am").get_meeting_days(), (Days{"Tue", "Thu"}));
    EXPECT_TRUE(make_section({""}, "", "").get_meeting_days().empty());
    EXPECT_TRUE(make_section({"{}"}, "", "").get_meeting_days().empty());
}

TEST(SplitList, TrimsEachPartAndDropsBlanks) {
    using Names = std::vector<std::string>;
    EXPECT_EQ(split_list("", '\x1f'), Names{});
    EXPECT_EQ(split_list("Instructor 01", '\x1f'), Names{"Instructor 01"});
    EXPECT_EQ(split_list("Mika Sumida\x1f" "Chamsi Hssaine", '\x1f'), (Names{"Mika Sumida", "Chamsi Hssaine"}));
    EXPECT_EQ(split_list(" A \x1f\x1f" "B ", '\x1f'), (Names{"A", "B"}));
    EXPECT_EQ(split_list("Charles (Kiki) Crawford", '\x1f'), Names{"Charles (Kiki) Crawford"});
    EXPECT_EQ(split_list("Mon,Wed,Fri", ','), (Names{"Mon", "Wed", "Fri"}));
    // Spring 2027's largest teaching team has 14 names.
    std::string fourteen;
    Names expected;
    for (int i = 1; i <= 14; ++i) {
        expected.push_back("Instructor " + std::to_string(i));
        fourteen += (i > 1 ? "\x1f" : "") + expected.back();
    }
    EXPECT_EQ(split_list(fourteen, '\x1f'), expected);
}

Section taught_by(std::vector<std::string> instructors) {
    return Section("Lecture", {"Mon"}, {"9:00 am", "9:50 am"}, /*location=*/"",
                   /*num_registered=*/0, /*num_seats=*/10, std::move(instructors));
}

// Co-taught sections keep each name (looked up one at a time) and show them as "A, B", the
// API's format; the frontend splits that into one card each.
TEST(Section, InstructorsOneByOneAndJoinedForDisplay) {
    const Section co = taught_by({"Mika Sumida", "Chamsi Hssaine"});
    EXPECT_EQ(co.get_instructors(), (std::vector<std::string>{"Mika Sumida", "Chamsi Hssaine"}));
    EXPECT_EQ(co.get_instructor(), "Mika Sumida, Chamsi Hssaine");
    EXPECT_EQ(taught_by({" Instructor 01 "}).get_instructor(), "Instructor 01");
    EXPECT_EQ(taught_by({}).get_instructor(), "");  // TBA
    EXPECT_TRUE(taught_by({" ", ""}).get_instructors().empty());
}

// sections_conflict: the one clash rule, between courses and (Phase 2) inside an option.
TEST(SectionsConflict, SameDayAndOverlappingTimesClash) {
    // BISC 220: lecture 13028 Tue/Thu 2:00-3:20 pm, lab 13158 Tue 2:00-4:50 pm.
    const Section lecture = make_section({"{Tue,Thu}"}, "2:00 pm", "3:20 pm");
    const Section lab = make_section({"{Tue}"}, "2:00 pm", "4:50 pm");
    EXPECT_TRUE(sections_conflict(lecture, lab));
    EXPECT_TRUE(sections_conflict(lab, lecture));
}

TEST(SectionsConflict, DifferentDaysOrBackToBackDontClash) {
    const Section mwf = make_section({"{Mon,Wed,Fri}"}, "1:00 pm", "1:50 pm");
    EXPECT_FALSE(sections_conflict(mwf, make_section({"{Tue,Thu}"}, "1:00 pm", "1:50 pm")));
    EXPECT_FALSE(sections_conflict(mwf, make_section({"{Wed}"}, "1:50 pm", "3:50 pm")));
    EXPECT_TRUE(sections_conflict(mwf, make_section({"{Wed}"}, "1:00 pm", "3:50 pm")));  // CHEM 105A 17219 + 17232
}

TEST(SectionsConflict, TbaNeverClashes) {
    const Section lecture = make_section({"{Mon}"}, "10:00 am", "10:50 am");
    EXPECT_FALSE(sections_conflict(lecture, make_section({"{Mon}"}, "", "")));
    EXPECT_FALSE(sections_conflict(lecture, make_section({"{Mon}"}, "TBA", "TBA")));
    EXPECT_FALSE(sections_conflict(lecture, make_section({}, "10:00 am", "10:50 am")));  // no days
}

}  // namespace
