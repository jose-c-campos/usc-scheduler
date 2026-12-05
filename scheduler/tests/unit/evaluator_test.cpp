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

}  // namespace
