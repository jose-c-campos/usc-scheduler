// #pragma once
// #include <string>
// #include <vector>
// #include <map>

// class UserPreferences {
// public:
//     // Constructors
//     UserPreferences();
//     UserPreferences(const std::map<std::string, double>& pref_map, 
//                    const std::vector<std::string>& days_off = {});
    
//     // Morning vs. Afternoon preference
//     // -1 = prefer morning, 0 = no preference, 1 = prefer afternoon
//     void set_time_of_day_preference(int preference);
//     int get_time_of_day_preference() const;
    
//     // Days off preference (max 4)
//     void set_days_off(const std::vector<std::string>& days);
//     std::vector<std::string> get_days_off() const;
    
//     // Lecture length preference
//     // -1 = prefer shorter, 0 = no preference, 1 = prefer longer
//     void set_lecture_length_preference(int preference);
//     int get_lecture_length_preference() const;
    
//     // Lab and discussion preferences (0 = no preference, 1 = avoid)
//     void set_avoid_labs(bool avoid);
//     bool get_avoid_labs() const;
    
//     void set_avoid_discussions(bool avoid);
//     bool get_avoid_discussions() const;
    
//     // Get all preferences as a map
//     std::map<std::string, double> to_map() const;
    
// private:
//     int time_of_day_preference;         // -1, 0, 1
//     std::vector<std::string> days_off;  // e.g., ["Mon", "Fri"]
//     int lecture_length_preference;      // -1, 0, 1
//     bool avoid_labs;                    // true/false
//     bool avoid_discussions;             // true/false
// };

#pragma once
#include <vector>
#include <string>

class UserPreferences {
public:
    // Time of Day zones, by a section's start time (the user, 2026-12-05): morning before
    // 12:00 pm, afternoon 12:00-4:59 pm, evening 5:00 pm or later. No outer limits, so a
    // 7:00 am class is morning. A start exactly on a boundary belongs to the later zone.
    static constexpr int kMorning = 1;
    static constexpr int kAfternoon = 2;
    static constexpr int kEvening = 4;
    static int time_zone_of(double start_hour);  // kMorning, kAfternoon or kEvening

    // Constructor
    UserPreferences();

    // Preference setters. Each takes the site's value as the API sends it (server.js
    // formatForCli); anything it doesn't know means no preference.
    // Time of Day: up to two choices, comma-separated, meaning either ("morning,evening").
    void set_time_of_day_preference(const std::string& pref);
    void set_days_off(const std::vector<std::string>& days);
    // Class Length: "shorter-frequent" or "longer-less-frequent" (also "shorter" / "longer").
    void set_lecture_length_preference(const std::string& pref);
    void set_avoid_labs(bool avoid);
    void set_avoid_discussions(bool avoid);
    void set_exclude_full_sections(bool exclude); // New setter
    
    // Preference getters
    int get_time_of_day_zones() const;  // kMorning | kAfternoon | kEvening; 0 = no preference
    // A reference, not a copy: day_bundle took begin() and end() from two separate calls,
    // which were two different temporary vectors (undefined behaviour; a segfault on
    // every search with a day off, in the production build).
    const std::vector<std::string>& get_days_off() const;
    int get_lecture_length_preference() const;
    bool get_avoid_labs() const;
    bool get_avoid_discussions() const;
    bool get_exclude_full_sections() const; // New getter
    
private:
    int time_of_day_zones_; // kMorning | kAfternoon | kEvening, 0 for no preference
    std::vector<std::string> days_off_;
    int lecture_length_preference_; // -1 for shorter, 0 for no preference, 1 for longer
    bool avoid_labs_;
    bool avoid_discussions_;
    bool exclude_full_sections_{true}; // Default to true
};