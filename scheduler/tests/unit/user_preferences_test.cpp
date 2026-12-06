// Unit tests for UserPreferences: the site's names for each Preferences input, as the API
// sends them (server.js formatForCli). No database.
#include <gtest/gtest.h>

#include <string>

#include "user_preferences.h"

namespace {

int class_length(const std::string& value) {
    UserPreferences prefs;
    prefs.set_lecture_length_preference(value);
    return prefs.get_lecture_length_preference();
}

// Until the sprint's Phase 1A the engine knew only "shorter" and "longer", which the site never
// sends, so Class Length did nothing.
TEST(UserPreferences, ClassLengthAcceptsTheSiteNames) {
    EXPECT_EQ(class_length("shorter-frequent"), -1);      // Shorter & Frequent
    EXPECT_EQ(class_length("longer-less-frequent"), 1);   // Longer & Less Frequent
    EXPECT_EQ(class_length("shorter"), -1);               // the engine's own names still work
    EXPECT_EQ(class_length("longer"), 1);
}

TEST(UserPreferences, ClassLengthAnythingElseIsNoPreference) {
    EXPECT_EQ(class_length(""), 0);
    EXPECT_EQ(class_length("no-preference"), 0);
    EXPECT_EQ(class_length("medium"), 0);
}

int zones(const std::string& value) {
    UserPreferences prefs;
    prefs.set_time_of_day_preference(value);
    return prefs.get_time_of_day_zones();
}

constexpr int kMorning = UserPreferences::kMorning;
constexpr int kAfternoon = UserPreferences::kAfternoon;
constexpr int kEvening = UserPreferences::kEvening;

TEST(UserPreferences, TimeOfDayTakesUpToTwoChoices) {
    EXPECT_EQ(zones("morning"), kMorning);
    EXPECT_EQ(zones("evening"), kEvening);
    EXPECT_EQ(zones("morning,evening"), kMorning | kEvening);
    EXPECT_EQ(zones("afternoon,evening"), kAfternoon | kEvening);
    EXPECT_EQ(zones(" afternoon , evening "), kAfternoon | kEvening);
    EXPECT_EQ(zones("morning,someday"), kMorning);  // an unknown word is skipped
}

TEST(UserPreferences, TimeOfDayAnythingElseIsNoPreference) {
    EXPECT_EQ(zones(""), 0);
    EXPECT_EQ(zones("no-preference"), 0);
    EXPECT_EQ(zones("someday"), 0);
    EXPECT_EQ(zones(","), 0);
}

// Morning before 12:00 pm, afternoon 12:00-4:59 pm, evening 5:00 pm or later.
TEST(UserPreferences, TimeZoneByStartHour) {
    EXPECT_EQ(UserPreferences::time_zone_of(7.0), kMorning);              // no outer limits
    EXPECT_EQ(UserPreferences::time_zone_of(11.0 + 59.0 / 60), kMorning);  // 11:59 am
    EXPECT_EQ(UserPreferences::time_zone_of(12.0), kAfternoon);           // noon
    EXPECT_EQ(UserPreferences::time_zone_of(16.0 + 59.0 / 60), kAfternoon); // 4:59 pm
    EXPECT_EQ(UserPreferences::time_zone_of(17.0), kEvening);             // 5:00 pm
    EXPECT_EQ(UserPreferences::time_zone_of(21.5), kEvening);
}

}  // namespace
