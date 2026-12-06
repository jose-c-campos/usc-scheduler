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

    // meeting_days: day names, or lists of them as the database writes them ("{Mon,Wed}",
    // "Mon,Wed"); they're split and kept once. instructors: one name per instructor (several
    // for a co-taught section, none when TBA); each is trimmed and blanks are dropped.
    Section(std::string sectionType,
            std::vector<std::string> meeting_days,
            std::pair<std::string, std::string> meeting_times,
            std::string location,
            int num_registered,
            int num_seats,
            std::vector<std::string> instructors = {},
            std::string section_number = "",
            std::string link_letter = "");
    
    // Methods - declarations only, no implementations here
    std::string get_section_type() const;
    const std::vector<std::string>& get_meeting_days() const;
    const std::pair<std::string, std::string>& get_meeting_times() const;
    std::string get_location() const;
    int get_num_registered() const;
    int get_num_seats() const;
    // "A, B" for a co-taught section (the API's formatProfessor format), "" when TBA.
    std::string get_instructor() const;
    // Each instructor's name; empty when TBA. Ratings are looked up one name at a time.
    const std::vector<std::string>& get_instructors() const;
    std::string get_section_number() const;
    std::string to_string() const;
    // Full: as many students registered as there are seats (a 0-seat section is full).
    // An unknown capacity is never full, and an unknown enrolment counts as 0.
    bool is_full() const;

    // USC's link letter (sections.bundle_key), or "" when it has none. It says which
    // sections pair: build_bundles (bundles.h) groups a course's sections by it.
    const std::string& get_link_letter() const;
    std::string get_start_time() const;  // Remove any implementation
    std::string get_end_time() const;    // Remove any implementation
    uint8_t get_day_bits() const;        // Mon 0x01, Tue 0x02, ... Sun 0x40; 0 when no days
    int get_num_registered_students() const;  // Returns the number of enrolled students

    // Day bits from day names, short or full ("Mon", "Monday", "Tues"...); unknown names add
    // nothing. The one day parser: sections' days (for clashes) and the student's days off
    // (day_bundle) both go through it, so the two spellings can't disagree.
    static uint8_t day_bits_from_names(const std::vector<std::string>& days);

private:
    std::string sectionType;
    std::vector<std::string> meeting_days;
    std::pair<std::string, std::string> meeting_times;
    std::string location;
    int num_registered;
    int num_seats;
    std::vector<std::string> instructors;
    std::string section_number;
    std::string link_letter;
    // Computed once from meeting_days: conflict checks read it for every pair of sections.
    uint8_t day_bits = 0;
};

// Splits text on sep, trims each piece and drops the blank ones:
// split_list(" A \x1f\x1fB", '\x1f') -> {"A", "B"}. The section query joins the instructors
// array with '\x1f' (the unit separator, in no name) and the days with ','.
std::vector<std::string> split_list(const std::string& text, char sep);

// True when two sections meet on a common day at overlapping times. This is the one clash
// rule: between courses (ScheduleGenerator::packages_conflict) and, from Phase 2, inside one
// course's option.
// - A section with no days, or with a TBA or missing time, never clashes.
// - Back-to-back classes (one ends as the other starts) don't clash.
bool sections_conflict(const Section& a, const Section& b);
