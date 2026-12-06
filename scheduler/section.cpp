// section.cpp
#include "section.h"
#include "time_utils.h"
#include <sstream>
#include <algorithm>

std::vector<std::string> split_list(const std::string& text, char sep) {
    std::vector<std::string> parts;
    std::string part;
    std::istringstream in(text);
    while (std::getline(in, part, sep)) {
        const auto first = part.find_first_not_of(" \t\r\n");
        if (first == std::string::npos) continue;  // blank
        parts.push_back(part.substr(first, part.find_last_not_of(" \t\r\n") - first + 1));
    }
    return parts;
}

Section::Section(std::string sectionType,
                 std::vector<std::string> meeting_days,
                 std::pair<std::string, std::string> meeting_times,
                 std::string location,
                 int num_registered,
                 int num_seats,
                 std::vector<std::string> instructors,
                 std::string section_number,
                 std::string link_letter)
    : sectionType(sectionType),
      meeting_times(meeting_times),
      location(location),
      num_registered(num_registered),
      num_seats(num_seats),
      section_number(section_number),
      link_letter(link_letter) {
    // Days once each, parsed: "{Mon,Wed}" (the database's array text) or "Mon,Wed" become
    // Mon, Wed. Until the sprint's Phase 1C the raw token was kept next to them, and the
    // JSON read "{Mon,Wed}, Mon, Wed".
    for (std::string token : meeting_days) {
        token.erase(std::remove(token.begin(), token.end(), '{'), token.end());
        token.erase(std::remove(token.begin(), token.end(), '}'), token.end());
        for (auto& day : split_list(token, ',')) this->meeting_days.push_back(std::move(day));
    }
    day_bits = day_bits_from_names(this->meeting_days);
    for (const auto& name : instructors) {
        for (auto& clean : split_list(name, '\x1f')) this->instructors.push_back(std::move(clean));
    }
}

// Replaces Section::conflicts_with, which nothing called and which compared day names
// instead of day bits. Same rule as packages_conflict's inner loop before this was shared.
bool sections_conflict(const Section& a, const Section& b) {
    if ((a.get_day_bits() & b.get_day_bits()) == 0) return false;  // no common day
    const auto& [a_start, a_end] = a.get_meeting_times();
    const auto& [b_start, b_end] = b.get_meeting_times();
    if (a_start.empty() || a_end.empty() || b_start.empty() || b_end.empty() ||
        a_start == "TBA" || b_start == "TBA") {
        return false;
    }
    return TimeUtils::times_overlap(a_start, a_end, b_start, b_end);
}

bool Section::is_full() const {
    if (num_seats == kUnknownCount) return false;
    return std::max(num_registered, 0) >= num_seats;
}

std::string Section::to_string() const {
    std::stringstream ss;
    ss << "Section(" << section_number << ": ";
    
    // Format meeting days
    for (const auto& day : meeting_days) {
        ss << day;
    }
    
    // Format meeting times
    ss << " " << meeting_times.first << "-" << meeting_times.second;
    
    // Add instructor if available
    if (!instructors.empty()) {
        ss << ", " << get_instructor();
    } else {
        ss << ", None";
    }
    
    ss << ")";
    return ss.str();
}

// Add the missing time getters
std::string Section::get_start_time() const {
    return meeting_times.first;
}

std::string Section::get_end_time() const {
    return meeting_times.second;
}

const std::string& Section::get_link_letter() const {
    return link_letter;
}

// Implement other getters that might be missing
std::string Section::get_section_type() const {
    return sectionType;
}

const std::vector<std::string>& Section::get_meeting_days() const {
    return meeting_days;
}

const std::pair<std::string, std::string>& Section::get_meeting_times() const {
    return meeting_times;
}

std::string Section::get_location() const {
    return location;
}

int Section::get_num_registered() const {
    return num_registered;
}

int Section::get_num_seats() const {
    return num_seats;
}

std::string Section::get_instructor() const {
    std::string joined;
    for (const auto& name : instructors) {
        if (!joined.empty()) joined += ", ";
        joined += name;
    }
    return joined;
}

const std::vector<std::string>& Section::get_instructors() const {
    return instructors;
}

std::string Section::get_section_number() const {
    return section_number;
}

uint8_t Section::get_day_bits() const {
    return day_bits;
}

uint8_t Section::day_bits_from_names(const std::vector<std::string>& days) {
    uint8_t bits = 0;
    for (const auto& day : days) {
        // Monday
        if (day == "Mon"      || day == " Mon"     || day == "Mon "   ||
            day == "Monday"   || day == " Monday"  || day == "Monday ")
            bits |= 0x01;

        // Tuesday
        if (day == "Tue"      || day == " Tue"     || day == "Tue "   ||
            day == "Tues"     || day == " Tues"    || day == "Tues "  ||
            day == "Tu"       || day == " Tu"      || day == "Tu "    ||
            day == "Tuesday"  || day == " Tuesday" || day == "Tuesday ")
            bits |= 0x02;

        // Wednesday
        if (day == "Wed"      || day == " Wed"     || day == "Wed "   ||
            day == "Wednesday"|| day == " Wednesday"|| day == "Wednesday ")
            bits |= 0x04;

        // Thursday
        if (day == "Thu"      || day == " Thu"     || day == "Thu "   ||
            day == "Thur"     || day == " Thur"    || day == "Thur "  ||
            day == "Thurs"    || day == " Thurs"   || day == "Thurs " ||
            day == "Th"       || day == " Th"      || day == "Th "    ||
            day == "Thursday" || day == " Thursday"|| day == "Thursday ")
            bits |= 0x08;

        // Friday
        if (day == "Fri"      || day == " Fri"     || day == "Fri "   ||
            day == "Friday"   || day == " Friday"  || day == "Friday ")
            bits |= 0x10;

        // Saturday
        if (day == "Sat"      || day == " Sat"     || day == "Sat "   ||
            day == "Saturday" || day == " Saturday"|| day == "Saturday ")
            bits |= 0x20;

        // Sunday
        if (day == "Sun"      || day == " Sun"     || day == "Sun "   ||
            day == "Sunday"   || day == " Sunday"  || day == "Sunday ")
            bits |= 0x40;
    }
    return bits;
}

// Add this method if it's not already there:

int Section::get_num_registered_students() const {
    return num_registered;  // Using your existing field name
}

// Add any other missing implementations from your section.cpp file here