#include "user_preferences.h"

#include <sstream>

int UserPreferences::time_zone_of(double start_hour) {
    if (start_hour < 12.0) return kMorning;
    if (start_hour < 17.0) return kAfternoon;
    return kEvening;
}

UserPreferences::UserPreferences()
    : time_of_day_zones_(0),
      lecture_length_preference_(0),
      avoid_labs_(false),
      avoid_discussions_(false),
      exclude_full_sections_(true) { // Default to true
}

void UserPreferences::set_days_off(const std::vector<std::string>& days) {
    days_off_ = days;
}

void UserPreferences::set_avoid_labs(bool avoid) {
    avoid_labs_ = avoid;
}

void UserPreferences::set_avoid_discussions(bool avoid) {
    avoid_discussions_ = avoid;
}

void UserPreferences::set_time_of_day_preference(const std::string& pref) {
    // "morning", "afternoon,evening"...: each known word adds its zone; spaces around a word
    // and unknown words (including "no-preference") are ignored.
    time_of_day_zones_ = 0;
    std::stringstream list(pref);
    std::string word;
    while (std::getline(list, word, ',')) {
        const auto first = word.find_first_not_of(" \t");
        if (first == std::string::npos) continue;
        word = word.substr(first, word.find_last_not_of(" \t") - first + 1);
        if (word == "morning") time_of_day_zones_ |= kMorning;
        else if (word == "afternoon") time_of_day_zones_ |= kAfternoon;
        else if (word == "evening") time_of_day_zones_ |= kEvening;
    }
}

void UserPreferences::set_lecture_length_preference(const std::string& pref) {
    if (pref == "shorter-frequent" || pref == "shorter") {
        lecture_length_preference_ = -1;
    } else if (pref == "longer-less-frequent" || pref == "longer") {
        lecture_length_preference_ = 1;
    } else {
        lecture_length_preference_ = 0;
    }
}

void UserPreferences::set_exclude_full_sections(bool exclude) {
    exclude_full_sections_ = exclude;
}

bool UserPreferences::get_exclude_full_sections() const {
    return exclude_full_sections_;
}

const std::vector<std::string>& UserPreferences::get_days_off() const {
    return days_off_;
}

bool UserPreferences::get_avoid_labs() const {
    return avoid_labs_;
}

bool UserPreferences::get_avoid_discussions() const {
    return avoid_discussions_;
}

int UserPreferences::get_time_of_day_zones() const {
    return time_of_day_zones_;
}

int UserPreferences::get_lecture_length_preference() const {
    return lecture_length_preference_;
}