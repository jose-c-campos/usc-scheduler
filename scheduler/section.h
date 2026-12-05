// section.h
#pragma once

#include <cstdint>  // uint8_t (GCC 13+ no longer pulls it in through <string>)
#include <string>
#include <vector>
#include <utility>
#include <iostream>
#include <sstream>
#include <algorithm>

class Section {
public:
    // A seat count the database doesn't have (NULL), for num_registered or num_seats.
    static constexpr int kUnknownCount = -1;

    // Constructor
    Section(std::string sectionType, 
            std::vector<std::string> meeting_days,
            std::pair<std::string, std::string> meeting_times,
            std::string location, 
            int num_registered, 
            int num_seats,
            std::string instructor = "",
            std::string section_number = "",
            std::string parent_section_number = ""); // Added parent_section_number
    
    // Methods - declarations only, no implementations here
    std::string get_section_type() const;
    const std::vector<std::string>& get_meeting_days() const;
    const std::pair<std::string, std::string>& get_meeting_times() const;
    std::string get_location() const;
    int get_num_registered() const;
    int get_num_seats() const;
    std::string get_instructor() const;
    std::string get_section_number() const;
    std::string to_string() const;
    // Full: as many students registered as there are seats (a 0-seat section is full).
    // An unknown capacity is never full, and an unknown enrolment counts as 0.
    bool is_full() const;

    // These are the ones causing redefinition errors - remove implementations
    std::string get_parent_section_number() const; // Remove { return parent_section_number; }
    std::string get_start_time() const;  // Remove any implementation
    std::string get_end_time() const;    // Remove any implementation
    uint8_t get_day_bits() const;        // Mon 0x01, Tue 0x02, ... Sun 0x40; 0 when no days
    int get_num_registered_students() const;  // Returns the number of enrolled students

private:
    std::string sectionType;
    std::vector<std::string> meeting_days;
    std::pair<std::string, std::string> meeting_times;
    std::string location;
    int num_registered;
    int num_seats;
    std::string instructor;
    std::string section_number;
    std::string parent_section_number;
    // Computed once from meeting_days: conflict checks read it for every pair of sections.
    uint8_t day_bits = 0;

    static uint8_t compute_day_bits(const std::vector<std::string>& days);
};

// True when two sections meet on a common day at overlapping times. This is the one clash
// rule: between courses (ScheduleGenerator::packages_conflict) and, from Phase 2, inside one
// course's option.
// - A section with no days, or with a TBA or missing time, never clashes.
// - Back-to-back classes (one ends as the other starts) don't clash.
bool sections_conflict(const Section& a, const Section& b);
