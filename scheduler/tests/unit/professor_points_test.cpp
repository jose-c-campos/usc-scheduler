// Unit tests for professor_points (schedule_evaluator.h): the professor part of a
// schedule's score, from the ratings looked up for its instructors. No database.
//
// These pin today's scoring. Phase 4 (co-taught names) and Phase 5 (missing ratings)
// change what goes in; the user's rule stays: an unrated professor never gets a number,
// and a schedule with nobody rated gets no professor points.
#include <gtest/gtest.h>

#include <vector>

#include "schedule_evaluator.h"

namespace {

using Rating = DatabaseConnection::ProfessorRating;

Rating rated(double quality, double difficulty, double would_take_again,
             double course_quality = 0, double course_difficulty = 0) {
    Rating r;
    r.quality = quality;
    r.difficulty = difficulty;
    r.would_take_again = would_take_again;
    r.course_specific_quality = course_quality;
    r.course_specific_difficulty = course_difficulty;
    return r;
}

const Rating kUnrated{};  // what a lookup that finds nobody returns: every part unknown

TEST(ProfessorPoints, NobodyRatedScoresZero) {
    EXPECT_EQ(professor_points(std::vector<Rating>{}), 0.0);
    EXPECT_EQ(professor_points({kUnrated}), 0.0);
    EXPECT_EQ(professor_points({kUnrated, kUnrated}), 0.0);
}

TEST(ProfessorPoints, OneRatedProfessor) {
    // overall 4.0 + course 4.5 + would-take-again 80% (4.0 of 5) + (5 - difficulty 3.0)
    // = 14.5 of 20, doubled.
    EXPECT_DOUBLE_EQ(professor_points({rated(4.0, 3.0, 80.0, 4.5)}), 29.0);
}

TEST(ProfessorPoints, CourseQualityFallsBackToOverall) {
    // No course-specific quality: the overall 4.0 counts twice. 4 + 4 + 4 + 2 = 14.
    EXPECT_DOUBLE_EQ(professor_points({rated(4.0, 3.0, 80.0)}), 28.0);
}

TEST(ProfessorPoints, UnratedProfessorsAreLeftOutOfTheAverage) {
    const Rating a = rated(4.0, 3.0, 80.0, 4.5);
    EXPECT_DOUBLE_EQ(professor_points({a, kUnrated}), professor_points({a}));
    EXPECT_DOUBLE_EQ(professor_points({kUnrated, a, kUnrated}), professor_points({a}));
}

TEST(ProfessorPoints, RatedProfessorsAreAveragedPartByPart) {
    // overall (2 + 4) / 2 = 3; course 3; would-take-again (40% + 100%) / 2 = 70% = 3.5;
    // 5 - difficulty (4 + 2) / 2 = 2. Sum 11.5, doubled.
    EXPECT_DOUBLE_EQ(professor_points({rated(2.0, 4.0, 40.0), rated(4.0, 2.0, 100.0)}), 23.0);
}

// ── Co-taught sections (the sprint's Phase 1C) ───────────────────────────────────────────
using Sections = std::vector<std::vector<Rating>>;

TEST(ProfessorPoints, ACoTaughtSectionScoresBetweenItsInstructors) {
    const Rating low = rated(3.2, 3.0, 60.0);   // 3.2 + 3.2 + 3 + 2 = 11.4
    const Rating high = rated(3.7, 3.0, 60.0);  // 12.4
    const double co = professor_points(Sections{{low, high}});
    EXPECT_GT(co, professor_points({low}));
    EXPECT_LT(co, professor_points({high}));
    EXPECT_DOUBLE_EQ(co, 23.8);  // (11.4 + 12.4) / 2, doubled
}

TEST(ProfessorPoints, ACoTaughtSectionCountsOnce) {
    // a (14) and b (10) teach one section, c (16) another: (12 + 16) / 2 = 14, doubled.
    // As three separate entries it would be (14 + 10 + 16) / 3 = 13.3.
    const Rating a = rated(4.0, 3.0, 80.0), b = rated(2.0, 3.0, 80.0), c = rated(5.0, 3.0, 80.0);
    EXPECT_DOUBLE_EQ(professor_points(Sections{{a, b}, {c}}), 28.0);
}

TEST(ProfessorPoints, ACoTaughtSectionUsesItsRatedInstructors) {
    const Rating a = rated(4.0, 3.0, 80.0);  // 14
    EXPECT_DOUBLE_EQ(professor_points(Sections{{a, kUnrated}}), 28.0);
    EXPECT_DOUBLE_EQ(professor_points(Sections{{kUnrated, kUnrated}, {a}}), 28.0);  // left out
    EXPECT_EQ(professor_points(Sections{{kUnrated, kUnrated}}), 0.0);  // never a made-up number
}

// ── Missing parts (Phase 1C): left out, never counted as 0 ────────────────────────────────
Rating without_would_take_again(double quality, double difficulty) {
    Rating r;
    r.quality = quality;
    r.difficulty = difficulty;
    return r;
}

TEST(ProfessorPoints, AMissingWouldTakeAgainIsNotZeroPercent) {
    // 4 + 4 + (5 - 3) = 10 over three parts, scaled to four: 13.3, doubled 26.7.
    // As 0% it was 4 + 4 + 0 + 2 = 10 of 20: 20 points.
    EXPECT_NEAR(professor_points({without_would_take_again(4.0, 3.0)}), 80.0 / 3, 1e-9);
}

TEST(ProfessorPoints, AMissingDifficultyIsNotTheEasiest) {
    // A missing difficulty read 0, inverted to 5: the best possible. Now: 4 + 4 + 4 over three
    // parts = 16 of 20 (32 points), not 4 + 4 + 4 + 5 = 17 (34).
    Rating r;
    r.quality = 4.0;
    r.would_take_again = 80.0;
    EXPECT_DOUBLE_EQ(professor_points({r}), 32.0);
    r.difficulty = 0.0;  // a stored 0: RMP's difficulty runs 1-5, so none
    EXPECT_DOUBLE_EQ(professor_points({r}), 32.0);
}

TEST(ProfessorPoints, ZeroPercentWouldTakeAgainIsARealAnswer) {
    // 3 + 3 + 0 + 2 = 8 of 20.
    EXPECT_DOUBLE_EQ(professor_points({rated(3.0, 3.0, 0.0)}), 16.0);
}

TEST(ProfessorPoints, OnlyACourseQualityStillRates) {
    // No overall rating, a course one: course 4 (also the course part) + would-take-again 4
    // + (5 - 3) over three parts.
    Rating r;
    r.course_specific_quality = 4.0;
    r.would_take_again = 80.0;
    r.difficulty = 3.0;
    EXPECT_NEAR(professor_points({r}), 2 * (4.0 + 4.0 + 2.0) * 4 / 3, 1e-9);
}

TEST(ProfessorPoints, ALowRatingStillBeatsNone) {
    EXPECT_GT(professor_points({rated(2.2, 4.5, 20.0)}), professor_points({kUnrated}));
}

TEST(ProfessorPoints, StaysWithinZeroToForty) {
    EXPECT_DOUBLE_EQ(professor_points({rated(5.0, 0.0, 100.0, 5.0)}), 40.0);
    EXPECT_DOUBLE_EQ(professor_points({rated(5.0, 9.0, 100.0, 5.0)}), 30.0);  // difficulty clamped to 5
    const double low = professor_points({rated(0.1, 5.0, 0.0, 0.1)});
    EXPECT_GT(low, 0.0);
    EXPECT_LT(low, 1.0);
}

}  // namespace
