// Unit tests for ScheduleEvaluator's score parts that need no database.
//
// The evaluator only queries the database for instructors' ratings. These schedules have
// no instructors, so it runs with no connection at all.
#include <gtest/gtest.h>

#include <string>
#include <vector>

#include "schedule_evaluator.h"
#include "schedule_generator.h"
#include "user_preferences.h"

namespace {

Section meeting(std::string type, std::string days, std::string start, std::string end) {
    // days in the database's text form, e.g. "{Mon,Wed,Fri}"
    return Section(std::move(type), {std::move(days)}, {std::move(start), std::move(end)},
                   /*location=*/"", /*num_registered=*/0, /*num_seats=*/10);
}

Schedule one_course(std::vector<Section> sections) {
    Schedule schedule;
    schedule.emplace_back(0, "TEST 101", 0, std::move(sections));
    return schedule;
}

UserPreferences days_off(std::vector<std::string> days) {
    UserPreferences prefs;
    prefs.set_days_off(days);
    return prefs;
}

double days_part(const Schedule& schedule, const UserPreferences& prefs) {
    const ScheduleEvaluator evaluator(/*db=*/nullptr);
    return evaluator.get_score_breakdown(schedule, prefs).at("days");
}

// The days part: 20, minus 5 for each day off that has a class. Until 2026-12-04 any day off
// crashed the search (a segfault in the production build): day_bundle read the days off
// from two different temporary copies.
TEST(ScheduleEvaluator, DaysOffLoseFivePointsEachDayThatHasClass) {
    const Schedule mwf = one_course({meeting("Lecture", "{Mon,Wed,Fri}", "10:00 am", "10:50 am"),
                                     meeting("Lab", "{Tue}", "2:00 pm", "4:50 pm")});
    EXPECT_EQ(days_part(mwf, days_off({})), 0.0);  // no preference
    EXPECT_EQ(days_part(mwf, days_off({"Thu"})), 20.0);
    EXPECT_EQ(days_part(mwf, days_off({"Fri"})), 15.0);
    EXPECT_EQ(days_part(mwf, days_off({"Mon", "Fri"})), 10.0);
    EXPECT_EQ(days_part(mwf, days_off({"Mon", "Tue", "Wed", "Fri"})), 0.0);
}

TEST(ScheduleEvaluator, DaysOffSurviveManySchedules) {
    // The crash depended on where the two copies landed in memory, so score many schedules.
    const UserPreferences prefs = days_off({"Mon", "Fri"});
    const Schedule tue_thu = one_course({meeting("Lecture", "{Tue,Thu}", "9:30 am", "10:50 am")});
    for (int i = 0; i < 1000; ++i) ASSERT_EQ(days_part(tue_thu, prefs), 20.0);
}

// The site sends days off by their full names ("Friday"; server.js formatForCli), and until the
// sprint's Phase 1A the engine compared them with "Fri", so a day off never counted.
TEST(ScheduleEvaluator, DaysOffAcceptTheSiteNames) {
    const Schedule mwf = one_course({meeting("Lecture", "{Mon,Wed,Fri}", "10:00 am", "10:50 am"),
                                     meeting("Lab", "{Tue}", "2:00 pm", "4:50 pm")});
    EXPECT_EQ(days_part(mwf, days_off({"Friday"})), 15.0);  // was 20
    EXPECT_EQ(days_part(mwf, days_off({"Monday", "Friday"})), 10.0);
    EXPECT_EQ(days_part(mwf, days_off({"Thursday"})), 20.0);
    EXPECT_EQ(days_part(mwf, days_off({"Friday", "Fri"})), 15.0);  // one day, however it's named
    EXPECT_EQ(days_part(mwf, days_off({"Someday"})), 20.0);        // an unknown name changes nothing
}

TEST(ScheduleEvaluator, DaysOffIgnoreSectionsWithNoDays) {
    const Schedule tba = one_course({meeting("Lecture", "{Tue,Thu}", "9:30 am", "10:50 am"),
                                     meeting("Lab", "", "TBA", "TBA")});
    EXPECT_EQ(days_part(tba, days_off({"Monday", "Friday"})), 20.0);
}

UserPreferences times(const std::string& value) {
    UserPreferences prefs;
    prefs.set_time_of_day_preference(value);
    return prefs;
}

double times_part(const Schedule& schedule, const UserPreferences& prefs) {
    const ScheduleEvaluator evaluator(/*db=*/nullptr);
    return evaluator.get_score_breakdown(schedule, prefs).at("times");
}

// Time of Day sends up to two choices as a list ("morning,evening"). Until Phase 1A the engine
// read only a single "morning" or "afternoon": Evening and any two choices did nothing.
TEST(ScheduleEvaluator, TimeOfDayTakesEveningAndTwoChoices) {
    const Schedule evening = one_course({meeting("Lecture", "{Tue}", "6:00 pm", "7:20 pm")});
    EXPECT_EQ(times_part(evening, times("evening")), 20.0);  // was 0
    const Schedule day_and_evening = one_course({meeting("Lecture", "{Mon,Wed}", "9:00 am", "9:50 am"),
                                                 meeting("Discussion", "{Tue}", "6:00 pm", "6:50 pm")});
    EXPECT_EQ(times_part(day_and_evening, times("morning,evening")), 20.0);  // was 0: either one counts
    EXPECT_EQ(times_part(day_and_evening, times("afternoon,evening")),
              times_part(day_and_evening, times("evening")));
    // One section outside the morning: some points, not all.
    EXPECT_GT(times_part(day_and_evening, times("morning")), 0.0);
    EXPECT_LT(times_part(day_and_evening, times("morning")), 20.0);
    EXPECT_EQ(times_part(evening, times("no-preference")), 0.0);
    EXPECT_EQ(times_part(evening, times("someday")), 0.0);  // unknown: no preference
}

// The zones by a section's start (the user, 2026-12-05): morning before 12:00 pm, afternoon
// 12:00-4:59 pm, evening 5:00 pm or later, with no outer limits.
TEST(ScheduleEvaluator, TimeOfDayZonesByStartTime) {
    const auto at = [](const std::string& start, const std::string& end) {
        return one_course({meeting("Lecture", "{Mon}", start, end)});
    };
    EXPECT_EQ(times_part(at("7:00 am", "7:50 am"), times("morning")), 20.0);     // was outside (from 8:00)
    EXPECT_EQ(times_part(at("11:30 am", "12:20 pm"), times("morning")), 20.0);   // was the afternoon's
    EXPECT_EQ(times_part(at("12:00 pm", "12:50 pm"), times("afternoon")), 20.0);
    EXPECT_EQ(times_part(at("4:30 pm", "5:20 pm"), times("afternoon")), 20.0);   // was the evening's
    EXPECT_EQ(times_part(at("5:00 pm", "5:50 pm"), times("evening")), 20.0);
    EXPECT_LT(times_part(at("5:00 pm", "5:50 pm"), times("afternoon")), 20.0);
    EXPECT_LT(times_part(at("12:00 pm", "12:50 pm"), times("morning")), 20.0);
    EXPECT_EQ(times_part(one_course({meeting("Lecture", "", "TBA", "TBA")}), times("evening")), 0.0);
}

}  // namespace
