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

// ── Phase 1B: no dead zones in the score ──────────────────────────────────────────────────

// Time of Day is the share of sections starting in your times. The old rule, 20 minus 5 per
// section outside them, hit 0 at four sections, so with Evening a four-course schedule
// scored 0 whatever it held, and the choice did nothing.
TEST(ScheduleEvaluator, TimeOfDayIsTheShareOfSectionsInYourTimes) {
    std::vector<Section> days = {meeting("Lecture", "{Mon}", "9:00 am", "9:50 am"),
                                 meeting("Lecture", "{Tue}", "9:00 am", "9:50 am"),
                                 meeting("Lecture", "{Wed}", "9:00 am", "9:50 am"),
                                 meeting("Lecture", "{Thu}", "9:00 am", "9:50 am"),
                                 meeting("Lecture", "{Fri}", "9:00 am", "9:50 am")};
    const Schedule none_of_five = one_course(days);
    days.push_back(meeting("Discussion", "{Mon}", "6:00 pm", "6:50 pm"));
    const Schedule one_of_six = one_course(days);
    EXPECT_GT(times_part(one_of_six, times("evening")), times_part(none_of_five, times("evening")));  // was 0 = 0
    EXPECT_NEAR(times_part(one_of_six, times("evening")), 20.0 / 6, 1e-9);
    EXPECT_EQ(times_part(none_of_five, times("evening")), 0.0);
    const Schedule half = one_course({meeting("Lecture", "{Mon,Wed}", "9:00 am", "9:50 am"),
                                      meeting("Discussion", "{Tue}", "6:00 pm", "6:50 pm")});
    EXPECT_EQ(times_part(half, times("evening")), 10.0);  // was 15
    EXPECT_EQ(times_part(half, times("morning,evening")), 20.0);
    const Schedule with_tba = one_course({meeting("Lecture", "{Tue}", "6:00 pm", "7:20 pm"),
                                          meeting("Lab", "", "TBA", "TBA")});
    EXPECT_EQ(times_part(with_tba, times("evening")), 20.0);  // a TBA start isn't counted either way
}

UserPreferences class_length(const std::string& value) {
    UserPreferences prefs;
    prefs.set_lecture_length_preference(value);
    return prefs;
}

UserPreferences avoiding(bool labs, bool discussions) {
    UserPreferences prefs;
    prefs.set_avoid_labs(labs);
    prefs.set_avoid_discussions(discussions);
    return prefs;
}

double misc_part(const Schedule& schedule, const UserPreferences& prefs) {
    const ScheduleEvaluator evaluator(/*db=*/nullptr);
    return evaluator.get_score_breakdown(schedule, prefs).at("misc");
}

// Class Length by minutes per meeting, on a scale that fits USC's lectures (110, 80, 170 and
// 50 minutes are this term's most common): Shorter = 10 x (170 - minutes) / 120, within 0..10,
// and Longer = 10 - Shorter. The old scale gave Shorter points only under 90 minutes (80 min:
// 1.1) and Longer only over 90 (80 min: 0).
TEST(ScheduleEvaluator, ClassLengthScaleFitsUscLectures) {
    const auto lecture = [](const std::string& start, const std::string& end) {
        return one_course({meeting("Lecture", "{Tue,Thu}", start, end)});
    };
    const Schedule m50 = lecture("10:00 am", "10:50 am");
    const Schedule m80 = lecture("10:00 am", "11:20 am");
    const Schedule m110 = lecture("10:00 am", "11:50 am");
    const Schedule m170 = lecture("2:00 pm", "4:50 pm");
    const Schedule m200 = lecture("2:00 pm", "5:20 pm");
    const UserPreferences shorter = class_length("shorter-frequent");
    const UserPreferences longer = class_length("longer-less-frequent");
    EXPECT_EQ(misc_part(m50, shorter), 10.0);
    EXPECT_EQ(misc_part(m80, shorter), 7.5);   // was 1.1
    EXPECT_EQ(misc_part(m110, shorter), 5.0);  // was 0
    EXPECT_EQ(misc_part(m170, shorter), 0.0);
    EXPECT_EQ(misc_part(m200, shorter), 0.0);
    EXPECT_EQ(misc_part(m50, longer), 0.0);
    EXPECT_EQ(misc_part(m80, longer), 2.5);    // was 0
    EXPECT_EQ(misc_part(m110, longer), 5.0);
    EXPECT_EQ(misc_part(m170, longer), 10.0);
    EXPECT_EQ(misc_part(m200, longer), 10.0);
}

// Every lecture-like section counts (the option builder's test: the type contains "Lecture").
// TAC 115's sections are all Lecture/Labs, so until Phase 1B Class Length did nothing there.
TEST(ScheduleEvaluator, ClassLengthCountsEveryLectureLikeSection) {
    const UserPreferences shorter = class_length("shorter-frequent");
    const Schedule lecture_lab = one_course({meeting("Lecture/Lab", "{Mon,Wed}", "10:00 am", "10:50 am"),
                                             meeting("Quiz", "{Fri}", "2:00 pm", "2:50 pm")});
    EXPECT_EQ(misc_part(lecture_lab, shorter), 10.0);  // was 0; the quiz doesn't count
    const Schedule averaged = one_course({meeting("Lecture", "{Mon,Wed}", "10:00 am", "10:50 am"),
                                          meeting("Lecture/Discussion", "{Tue}", "2:00 pm", "4:50 pm")});
    EXPECT_EQ(misc_part(averaged, shorter), 5.0);  // 50 and 170 minutes: 110 on average
    EXPECT_EQ(misc_part(one_course({meeting("Discussion", "{Fri}", "2:00 pm", "2:50 pm")}), shorter), 0.0);
    EXPECT_EQ(misc_part(one_course({meeting("Lecture", "", "TBA", "TBA")}), class_length("longer")), 0.0);
}

// Section Type: 10 / (1 + the sections of an avoided type). The old max(0, 2 - avoided) x 5
// scored every schedule with two or more the same 0.
TEST(ScheduleEvaluator, SectionTypeKeepsCountingAfterTwo) {
    const auto with_discussions = [](int n) {
        std::vector<Section> sections = {meeting("Lecture", "{Mon}", "9:00 am", "9:50 am")};
        for (int i = 0; i < n; ++i) sections.push_back(meeting("Discussion", "{Tue}", "9:00 am", "9:50 am"));
        return one_course(sections);
    };
    const UserPreferences prefs = avoiding(/*labs=*/false, /*discussions=*/true);
    EXPECT_EQ(misc_part(with_discussions(0), prefs), 10.0);
    EXPECT_EQ(misc_part(with_discussions(1), prefs), 5.0);
    EXPECT_GT(misc_part(with_discussions(2), prefs), misc_part(with_discussions(3), prefs));  // was 0 = 0
    EXPECT_EQ(misc_part(with_discussions(3), prefs), 2.5);
}

// Types by name: a type without "Lecture" that contains "Lab" is a lab ("Lab Required" too);
// Discussion and Quiz are discussions; a combined Lecture/Lab is a lecture.
TEST(ScheduleEvaluator, SectionTypeJudgesTypesByName) {
    const UserPreferences labs = avoiding(/*labs=*/true, /*discussions=*/false);
    EXPECT_EQ(misc_part(one_course({meeting("Lab Required", "{Fri}", "1:00 pm", "3:50 pm")}), labs), 5.0);  // was 10
    EXPECT_EQ(misc_part(one_course({meeting("Lab", "{Fri}", "1:00 pm", "3:50 pm")}), labs), 5.0);
    EXPECT_EQ(misc_part(one_course({meeting("Lecture/Lab", "{Mon}", "9:00 am", "9:50 am")}), labs), 10.0);
    const UserPreferences discussions = avoiding(/*labs=*/false, /*discussions=*/true);
    EXPECT_EQ(misc_part(one_course({meeting("Quiz", "{Fri}", "1:00 pm", "1:50 pm")}), discussions), 5.0);
    EXPECT_EQ(misc_part(one_course({meeting("Lecture/Discussion", "{Mon}", "9:00 am", "9:50 am")}), discussions), 10.0);
}

// Schedules rank by their full points, 0 to 100. The number shown tops out at 10.0 from 60
// points; ranking by it tied everything past that, so with two preferences set the best
// schedules fell back to section-number order (BUAD 307 with Afternoon + Thursday off: nine
// at 10.0). The ratings come through the evaluator's cache, so no database is needed.
TEST(ScheduleEvaluator, SchedulesRankByTheirFullPoints) {
    const auto taught_by = [](const std::string& who) {
        return one_course({Section("Lecture", {"{Mon}"}, {"9:00 am", "9:50 am"}, /*location=*/"",
                                   /*num_registered=*/0, /*num_seats=*/10, {who})});
    };
    DatabaseConnection::ProfessorRating forty;  // 5 + 5 + 100%/20 + (5 - 0) = 20, x 2
    forty.quality = 5.0;
    forty.course_specific_quality = 5.0;
    forty.would_take_again = 100.0;
    forty.difficulty = 0.0;
    DatabaseConnection::ProfessorRating thirty = forty;  // difficulty 5: 15, x 2
    thirty.difficulty = 5.0;
    std::map<std::pair<std::string, std::string>, DatabaseConnection::ProfessorRating> ratings;
    ratings[{"Prof Forty", "TEST 101"}] = forty;
    ratings[{"Prof Thirty", "TEST 101"}] = thirty;
    UserPreferences prefs = days_off({"Thursday"});  // no Thursday class: 20
    prefs.set_time_of_day_preference("morning");     // starts at 9:00 am: 20
    ScheduleEvaluator evaluator(/*db=*/nullptr);
    const double eighty = evaluator.evaluate_schedule_with_cache(taught_by("Prof Forty"), prefs, false, ratings);
    const double seventy = evaluator.evaluate_schedule_with_cache(taught_by("Prof Thirty"), prefs, false, ratings);
    EXPECT_GT(eighty, seventy);  // was a tie: both 10.0
    EXPECT_EQ(display_score(eighty), 10.0);  // both still show 10.0
    EXPECT_EQ(display_score(seventy), 10.0);
}

// Two schedules worth the same points must tie, so they fall back to section-number order.
// Points are averages, and a computer's sums can differ in the last digits: averaging
// Instructor 01 alone and Instructor 01 with Instructor 33 (the fixture's ACCT 371 + TAC 115)
// both give 23.2 on paper, but not bit for bit. Before the ranking used the full points, the
// 0-10 curve hid that by accident (found comparing with the old engine, 2026-12-06).
TEST(ScheduleEvaluator, EqualPointsTieWhateverTheArithmetic) {
    const auto by = [](const std::string& who, const std::string& type) {
        return Section(type, {"{Tue,Thu}"}, {"10:00 am", "11:50 am"}, /*location=*/"",
                       /*num_registered=*/0, /*num_seats=*/10, {who});
    };
    DatabaseConnection::ProfessorRating i01;  // 3.4 + 3.4 + 58%/20 + (5 - 3.1) = 11.6
    i01.quality = 3.4;
    i01.difficulty = 3.1;
    i01.would_take_again = 58.0;
    DatabaseConnection::ProfessorRating i33;  // 3.0 + 3.2 + 60%/20 + (5 - 2.6) = 11.6
    i33.quality = 3.0;
    i33.course_specific_quality = 3.2;
    i33.difficulty = 2.6;
    i33.would_take_again = 60.0;
    std::map<std::pair<std::string, std::string>, DatabaseConnection::ProfessorRating> ratings;
    ratings[{"Instructor 01", "TEST 101"}] = i01;
    ratings[{"Instructor 33", "TEST 101"}] = i33;
    ScheduleEvaluator evaluator(/*db=*/nullptr);
    const UserPreferences none;
    const double alone = evaluator.evaluate_schedule_with_cache(
        one_course({by("Instructor 01", "Lecture"), by("Instructor 01", "Discussion")}), none, false, ratings);
    const double with_33 = evaluator.evaluate_schedule_with_cache(
        one_course({by("Instructor 01", "Lecture"), by("Instructor 01", "Discussion"),
                    by("Instructor 33", "Lecture/Lab")}), none, false, ratings);
    EXPECT_EQ(alone, with_33);
    EXPECT_NEAR(alone, 23.2, 1e-9);
}

// ── Phase 1C: professors ──────────────────────────────────────────────────────────────────

// A co-taught section is looked up one instructor at a time. It used to be looked up as one
// joined name, which nobody has, so BUAD 311's co-taught lectures ranked as unrated.
TEST(ScheduleEvaluator, CoTaughtSectionsUseEachInstructorsRating) {
    const auto taught_by = [](std::vector<std::string> who) {
        return one_course({Section("Lecture", {"{Mon}"}, {"9:00 am", "9:50 am"}, /*location=*/"",
                                   /*num_registered=*/0, /*num_seats=*/10, std::move(who))});
    };
    DatabaseConnection::ProfessorRating low;   // 3.2 + 3.2 + 3 + 2 = 11.4
    low.quality = 3.2;
    low.difficulty = 3.0;
    low.would_take_again = 60.0;
    DatabaseConnection::ProfessorRating high = low;  // 12.4
    high.quality = 3.7;
    std::map<std::pair<std::string, std::string>, DatabaseConnection::ProfessorRating> ratings;
    ratings[{"Prof Low", "TEST 101"}] = low;
    ratings[{"Prof High", "TEST 101"}] = high;
    ScheduleEvaluator evaluator(/*db=*/nullptr);
    const UserPreferences none;
    const double co = evaluator.evaluate_schedule_with_cache(taught_by({"Prof Low", "Prof High"}), none, false, ratings);
    EXPECT_NEAR(co, 23.8, 1e-9);  // between 22.8 and 24.8, not unrated (0)
    EXPECT_GT(co, evaluator.evaluate_schedule_with_cache(taught_by({"Prof Low"}), none, false, ratings));
    EXPECT_LT(co, evaluator.evaluate_schedule_with_cache(taught_by({"Prof High"}), none, false, ratings));
}

// The weighted sum (the user's answer 5, 2026-12-05): a schedule where nobody is rated gets
// 0 professor points, never a made-up rating, but a much better fit to the student's
// preferences can still put it above a rated one.
TEST(ScheduleEvaluator, AnUnratedScheduleThatFitsBetterCanRankAboveARatedOne) {
    const auto section = [](std::vector<std::string> who, const std::string& days, const std::string& start,
                            const std::string& end) {
        return one_course({Section("Lecture", {days}, {start, end}, /*location=*/"",
                                   /*num_registered=*/0, /*num_seats=*/10, std::move(who))});
    };
    DatabaseConnection::ProfessorRating low;  // 2.2 + 2.2 + 1 + 0.5 = 5.9 of 20: 11.8 points
    low.quality = 2.2;
    low.difficulty = 4.5;
    low.would_take_again = 20.0;
    std::map<std::pair<std::string, std::string>, DatabaseConnection::ProfessorRating> ratings;
    ratings[{"Prof Low", "TEST 101"}] = low;
    ratings[{"Prof Unknown", "TEST 101"}] = DatabaseConnection::ProfessorRating{};
    UserPreferences prefs = days_off({"Friday"});
    prefs.set_time_of_day_preference("morning");
    ScheduleEvaluator evaluator(/*db=*/nullptr);
    // Unrated, Monday at 9:00 am: 0 + 20 (no Friday) + 20 (morning) = 40.
    const double unrated_fit = evaluator.evaluate_schedule_with_cache(
        section({"Prof Unknown"}, "{Mon}", "9:00 am", "9:50 am"), prefs, false, ratings);
    // Rated low, Friday at 2:00 pm: 11.8 + 15 + 0 = 26.8.
    const double rated_misfit = evaluator.evaluate_schedule_with_cache(
        section({"Prof Low"}, "{Fri}", "2:00 pm", "2:50 pm"), prefs, false, ratings);
    EXPECT_EQ(unrated_fit, 40.0);
    EXPECT_GT(unrated_fit, rated_misfit);
    // With the same fit, the rated professor ranks first.
    const double rated_fit = evaluator.evaluate_schedule_with_cache(
        section({"Prof Low"}, "{Mon}", "9:00 am", "9:50 am"), prefs, false, ratings);
    EXPECT_GT(rated_fit, unrated_fit);
}

// The number students see is exactly the curve from before Phase 1B, now in one function.
TEST(DisplayScore, KeepsTheCurveStudentsSee) {
    EXPECT_NEAR(display_score(0), 6.0 + 40.0 / 45.0 * 1.5, 1e-12);  // 7.33: nothing earned
    EXPECT_EQ(display_score(5), 7.5);
    EXPECT_EQ(display_score(20), 8.5);
    EXPECT_EQ(display_score(45), 9.4375);
    EXPECT_EQ(display_score(60), 10.0);
    EXPECT_EQ(display_score(100), 10.0);  // tops out
}

// Ranking by the full points and showing display_score keeps the list shown in descending
// order only because the curve never goes down.
TEST(DisplayScore, NeverDecreases) {
    for (int tenth = 1; tenth <= 1000; ++tenth) {
        ASSERT_GE(display_score(tenth / 10.0), display_score((tenth - 1) / 10.0)) << tenth / 10.0;
    }
}

}  // namespace
