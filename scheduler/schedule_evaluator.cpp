#include "schedule_evaluator.h"
#include "time_utils.h"
#include "bundles.h"
#include <algorithm>
#include <bitset>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <cmath>
#include <mutex>
#include <sstream>

// Helper function for clamping values since std::clamp is C++17
template<typename T>
T clamp(const T& value, const T& low, const T& high) {
    return value < low ? low : (value > high ? high : value);
}

/* ───────────────────────── ranking ────────────────────── */
namespace {
// Compares two schedules by their class codes and section numbers, in order: <0, 0 or >0.
int compare_by_sections(const Schedule& a, const Schedule& b) {
    const size_t items = std::min(a.size(), b.size());
    for (size_t i = 0; i < items; ++i) {
        if (int c = a[i].class_code.compare(b[i].class_code)) return c;
        const auto& sa = a[i].sections;
        const auto& sb = b[i].sections;
        const size_t n = std::min(sa.size(), sb.size());
        for (size_t j = 0; j < n; ++j) {
            if (int c = sa[j].get_section_number().compare(sb[j].get_section_number())) return c;
        }
        if (sa.size() != sb.size()) return sa.size() < sb.size() ? -1 : 1;
    }
    if (a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
    return 0;
}
}  // namespace

bool ranks_above(double score_a, const Schedule& a, double score_b, const Schedule& b) {
    if (score_a != score_b) return score_a > score_b;
    return compare_by_sections(a, b) < 0;
}

double display_score(double raw_points) {
    // Unchanged since before the sprint: a +40 base so a schedule that earns nothing still
    // shows about 7, then three straight pieces that meet at 45 and 60 boosted points.
    const double boosted = raw_points + 40.0;
    double shown;
    if (boosted >= 60) {         // 8.5-10.0 (and above, clamped)
        shown = 8.5 + (boosted - 60) * 1.5 / 40.0;
    } else if (boosted >= 45) {  // 7.5-8.5
        shown = 7.5 + (boosted - 45) * 1.0 / 15.0;
    } else {                     // 6.0-7.5
        shown = 6.0 + (boosted / 45.0) * 1.5;
    }
    return clamp(shown, 0.0, 10.0);
}

/* ───────────────────────── ctor ───────────────────────── */
ScheduleEvaluator::ScheduleEvaluator(std::shared_ptr<DatabaseConnection> db)
: db(std::move(db)) {}

/* ───────────────── section‑level helpers ──────────────── */
std::tuple<double,double,double>
ScheduleEvaluator::get_section_time_info(const Section& sec) const {
    const auto& st = sec.get_start_time();
    const auto& et = sec.get_end_time();
    if (st.empty() || et.empty() || st=="TBA" || et=="TBA") return {-1,-1,-1};
    double sh = TimeUtils::get_hour_from_time_string(st);
    double eh = TimeUtils::get_hour_from_time_string(et);
    double dur = eh - sh;
    if (dur < 0) dur += 24.0;        // overnight
    return {sh,eh,dur};
}

/* ───────────────── schedule‑wide helpers ──────────────── */
std::set<std::string>
ScheduleEvaluator::get_schedule_days_used(const Schedule& sched) const {
    uint8_t bits = 0;
    for (const auto& item : sched)
        for (const auto& s : item.sections) bits |= s.get_day_bits();

    static const std::vector<std::pair<uint8_t,const char*>> map {
        {1,"Mon"},{2,"Tue"},{4,"Wed"},{8,"Thu"},{16,"Fri"}
    };
    std::set<std::string> out;
    for (auto [b,d] : map) if (bits & b) out.insert(d);
    return out;
}

std::pair<double,double>
ScheduleEvaluator::get_schedule_time_range(const Schedule& sched) const {
    double earliest = 24.0, latest = 0.0;
    bool any = false;
    for (const auto& it : sched)
        for (const auto& s : it.sections) {
            auto [sh,eh,du] = get_section_time_info(s);
            if (sh<0) continue;
            earliest = std::min(earliest,sh);
            latest   = std::max(latest,eh);
            any = true;
        }
    return any ? std::make_pair(earliest,latest) : std::make_pair(-1.0,-1.0);
}

/* ─────────────────────── bundles ──────────────────────── */
double ScheduleEvaluator::professor_bundle(
        const Schedule& sched,
        std::map<std::pair<std::string,std::string>,
                 DatabaseConnection::ProfessorRating>* cache) const {

    auto pull_rating = [&](const std::string& prof,const std::string& code){
        std::pair<std::string,std::string> key{prof,code};
        if (cache) {
            auto it = cache->find(key);
            if (it!=cache->end()) return it->second;
        }
        auto r = db->get_professor_ratings(prof,code);
        if (cache) (*cache)[key] = r;
        return r;
    };

    // Each instructor looked up on their own (Phase 1C): a co-taught section used to be
    // looked up as one joined name, found nobody, and counted as unrated.
    std::vector<std::vector<DatabaseConnection::ProfessorRating>> sections;
    for (const auto& it : sched)
        for (const auto& s : it.sections) {
            if (s.get_instructors().empty()) continue;   // TBA
            std::vector<DatabaseConnection::ProfessorRating> instructors;
            for (const auto& name : s.get_instructors())
                instructors.push_back(pull_rating(name,it.class_code));
            sections.push_back(std::move(instructors));
        }
    return professor_points(sections);
}

namespace {
// The parts of professor_value the database has, each 0-5; std::nullopt when unrated.
std::optional<std::vector<double>> professor_parts(const DatabaseConnection::ProfessorRating& r) {
    // RMP's qualities and difficulties run 1-5: missing, or a stored 0, is no value.
    const auto real = [](const std::optional<double>& v) {
        return v && *v > 0 ? v : std::optional<double>{};
    };
    const auto overall = real(r.quality);
    const auto course = real(r.course_specific_quality);
    if (!overall && !course) return std::nullopt;                  // unrated
    std::vector<double> parts;
    if (overall) parts.push_back(*overall);
    parts.push_back(course ? *course : *overall);                  // course, else overall
    if (r.would_take_again) parts.push_back(*r.would_take_again/20.0);  // 0% is an answer
    if (const auto d = real(r.difficulty))
        parts.push_back(5.0 - clamp(*d,0.0,5.0));                  // lower is better: invert
    return parts;
}
}  // namespace

std::optional<double> professor_value(const DatabaseConnection::ProfessorRating& r) {
    // The parts known, scaled to four (Phase 1C): with every part known it's their plain sum,
    // as before; a missing part no longer counts as its worst (would-take-again 0%) or best
    // (difficulty 0 inverted to 5) value.
    const auto parts = professor_parts(r);
    if (!parts) return std::nullopt;
    const double sum = std::accumulate(parts->begin(), parts->end(), 0.0);
    return sum * 4.0 / static_cast<double>(parts->size());
}

double professor_points(
        const std::vector<std::vector<DatabaseConnection::ProfessorRating>>& sections) {
    double sum = 0;
    int rated_sections = 0;
    for (const auto& instructors : sections) {
        double section_sum = 0;
        int rated = 0;
        for (const auto& r : instructors)
            if (const auto value = professor_value(r)) { section_sum += *value; ++rated; }
        if (rated==0) continue;              // nobody rated: left out, never a number
        sum += section_sum / rated;          // a co-taught section counts once
        ++rated_sections;
    }
    if (rated_sections==0) return 0;
    /* bundle weight = 40: the 0-20 average, doubled */
    return 2.0 * sum / rated_sections;
}

double professor_points(const std::vector<DatabaseConnection::ProfessorRating>& ratings) {
    std::vector<std::vector<DatabaseConnection::ProfessorRating>> sections;
    for (const auto& r : ratings) sections.push_back({r});
    return professor_points(sections);
}

double ScheduleEvaluator::day_bundle(const Schedule& sched,
                                     const UserPreferences& prefs) const {
    if (prefs.get_days_off().empty()) return 0;      // no preference

    // The days off come as the site names them ("Friday"); the sections' days are parsed by the
    // same function, so "Friday" and "Fri" are one day. Weekdays only, as the site offers.
    // Unknown names add no day; a section with no days (TBA) never uses a day off.
    constexpr uint8_t kWeekdays = 0x1F;              // Mon..Fri
    const uint8_t unwanted = Section::day_bits_from_names(prefs.get_days_off()) & kWeekdays;
    uint8_t used = 0;
    for (const auto& item : sched)
        for (const auto& s : item.sections) used |= s.get_day_bits();

    /* max 20 pts, lose 5 for every day off that has class */
    const auto bad_days = std::bitset<8>(unwanted & used).count();
    return std::max(0.0, 20.0 - 5.0 * static_cast<double>(bad_days));
}

double ScheduleEvaluator::time_bundle(const Schedule& sched,
                                      const UserPreferences& prefs) const {
    const int zones = prefs.get_time_of_day_zones(); // up to two of morning / afternoon / evening
    if (zones==0) return 0;                          // no preference

    /* 20 x the share of sections whose *start* is in a chosen zone (Phase 1B). The old
       "20 minus 5 per section outside" reached 0 at four sections, so it stopped telling
       schedules apart. TBA starts count neither way; none known: 0, as before. */
    int timed = 0, in_your_times = 0;
    for (const auto& it : sched)
        for (const auto& s : it.sections) {
            auto [sh,eh,du] = get_section_time_info(s);
            if (sh<0) continue;                      // TBA: no start time
            ++timed;
            if (UserPreferences::time_zone_of(sh) & zones) ++in_your_times;
        }
    if (timed==0) return 0;
    return 20.0 * in_your_times / timed;
}

double ScheduleEvaluator::misc_bundle(const Schedule& sched,
                                      const UserPreferences& prefs) const {
    /* 10 pts lecture‑length, 10 pts lab/disc */
    double score = 0;

    /* Class Length (Phase 1B; the user's answer 4: minutes per meeting). The average over
       every lecture-like section (the option builder's test, so Lecture/Lab and
       Lecture/Discussion count), on a straight line across USC's common lengths:
       Shorter = 10 x (170 - minutes) / 120 within 0..10, Longer = 10 - Shorter.
       50 min -> 10 / 0, 80 -> 7.5 / 2.5, 110 -> 5 / 5, 170+ -> 0 / 10. No timed lecture: 0. */
    if (prefs.get_lecture_length_preference()!=0){
        std::vector<double> minutes;
        for (const auto& it : sched)
            for (const auto& s : it.sections)
                if (is_lecture_like(s.get_section_type())){
                    auto [sh,eh,du] = get_section_time_info(s);
                    if (du>0) minutes.push_back(std::round(du * 60.0));  // whole minutes
                }
        if (!minutes.empty()){
            const double avg = std::accumulate(minutes.begin(),minutes.end(),0.0)
                               / minutes.size();
            const double shorter = 10.0 * clamp((170.0 - avg) / 120.0, 0.0, 1.0);
            score += prefs.get_lecture_length_preference()<0 ? shorter : 10.0 - shorter;
        }
    }

    /* Section Type: 10 / (1 + the sections of an avoided type), so one fewer is always worth
       something (Phase 1B; it was max(0, 2 - n) x 5: 0 for every schedule with two or more).
       By name: a type that isn't lecture-like and contains "Lab" is a lab ("Lab Required"
       too); Discussion and Quiz are discussions; a combined Lecture/Lab is a lecture. */
    if (prefs.get_avoid_labs() || prefs.get_avoid_discussions()){
        int avoided = 0;
        for (const auto& it : sched)
            for (const auto& s : it.sections){
                const std::string t = s.get_section_type();
                const bool is_lab = !is_lecture_like(t) && t.find("Lab") != std::string::npos;
                const bool is_disc = t=="Discussion" || t=="Quiz";
                if ((is_lab && prefs.get_avoid_labs()) ||
                    (is_disc && prefs.get_avoid_discussions()))
                    ++avoided;
            }
        score += 10.0 / (1 + avoided);
    }

    return score;
}

/* ───────────────────── evaluation ─────────────────────── */
double ScheduleEvaluator::evaluate_schedule_with_cache(
    const Schedule& sched,const UserPreferences& prefs,bool verbose,
    std::map<std::pair<std::string,std::string>,
             DatabaseConnection::ProfessorRating>& cache) {

    if (sched.empty()) return -999;

    std::map<std::string,double> parts;
    parts["professor"] = professor_bundle(sched,&cache);
    parts["days"]      = day_bundle(sched,prefs);
    parts["times"]     = time_bundle(sched,prefs);
    parts["misc"]      = misc_bundle(sched,prefs);

    double sum = 0;
    for (auto& [k,v] : parts) sum += v;
    // Rounded to a millionth of a point, so schedules worth the same tie and fall back to
    // section-number order (ranks_above). The parts are averages, and equal values can differ
    // in a double's last digits (23.2 vs 23.200000000000003: Instructor 01 alone, and with
    // Instructor 33, in the fixture's ACCT 371 + TAC 115). Rounding keeps a strict order for
    // the sort, which comparing with a tolerance would not.
    const double raw = std::round(sum * 1e6) / 1e6;

    // Per-schedule detail only with --verbose. It used to print 2 lines for every schedule
    // scored, and the API streams each line to the student's browser (about 594,600 lines
    // for BISC 220 + CHEM 105A + WRIT 150). Written as one block, so threads don't
    // interleave.
    if (verbose) {
        std::ostringstream out;
        print_score_breakdown(parts, sched, out);
        out << "TOTAL (0-100, ranks the schedules): " << raw << '\n'
            << "RAW BREAKDOWN: professor=" << parts["professor"]
            << ", days=" << parts["days"]
            << ", times=" << parts["times"]
            << ", misc=" << parts["misc"] << '\n'
            << "SHOWN (0-10): " << display_score(raw) << '\n'
            << "-------------------------------------" << '\n';
        static std::mutex print_mutex;
        std::lock_guard<std::mutex> lock(print_mutex);
        std::cout << out.str() << std::flush;
    }

    // The full points rank the schedules (Phase 1B). Ranking by the shown 0-10 number tied
    // every schedule past 60 points at 10.0; output turns these into it with display_score().
    return raw;
}

/* thin wrappers */
double ScheduleEvaluator::evaluate_schedule(const Schedule& s,
                                            const UserPreferences& p,bool v){
    static thread_local std::map<std::pair<std::string,std::string>,
                                 DatabaseConnection::ProfessorRating> dummy;
    return evaluate_schedule_with_cache(s,p,v,dummy);
}
double ScheduleEvaluator::evaluate_schedule_with_cache(const Schedule& s,
              const UserPreferences& p,bool v){
    static thread_local std::map<std::pair<std::string,std::string>,
                                 DatabaseConnection::ProfessorRating> local;
    return evaluate_schedule_with_cache(s,p,v,local);
}

/* ─────────── breakdown helpers (for UI / debug) ───────── */
std::map<std::string,double>
ScheduleEvaluator::get_score_breakdown(const Schedule& s,
                                       const UserPreferences& p) const {
    std::map<std::string,double> parts;
    parts["professor"] = professor_bundle(s,nullptr);
    parts["days"]      = day_bundle(s,p);
    parts["times"]     = time_bundle(s,p);
    parts["misc"]      = misc_bundle(s,p);
    return parts;
}

/* ─────────── schedule diversity algorithm ───────────── */
std::vector<Schedule> ScheduleEvaluator::diversify_schedules(
        const std::vector<std::pair<Schedule, double>>& scored_schedules, 
        int count_to_return) const {
    
    if (scored_schedules.size() <= count_to_return) {
        std::vector<Schedule> result;
        for (const auto& pair : scored_schedules) {
            result.push_back(pair.first);
        }
        return result;
    }
    
    // First verify all schedules have the same number of spots
    // This ensures we only consider complete schedules
    size_t required_size = 0;
    for (const auto& [schedule, _] : scored_schedules) {
        if (required_size == 0) {
            required_size = schedule.size();
        } else if (schedule.size() != required_size) {
            std::cerr << "Warning: Found schedule with incorrect size: " 
                      << schedule.size() << " vs required " << required_size << std::endl;
        }
    }
    
    // Filter to only include complete schedules
    std::vector<std::pair<Schedule, double>> complete_schedules;
    for (const auto& pair : scored_schedules) {
        if (pair.first.size() == required_size) {
            complete_schedules.push_back(pair);
        }
    }
    
    if (complete_schedules.empty()) {
        std::cerr << "Error: No complete schedules found after filtering!" << std::endl;
        // Return whatever we have if nothing passes the filter
        std::vector<Schedule> fallback;
        size_t count = scored_schedules.size() < static_cast<size_t>(count_to_return) ? 
                      scored_schedules.size() : static_cast<size_t>(count_to_return);
        for (size_t i = 0; i < count; i++) {
            fallback.push_back(scored_schedules[i].first);
        }
        return fallback;
    }
    
    // Sort by score, ties by section numbers (ranks_above), so the order is repeatable
    std::vector<std::pair<Schedule, double>> sorted_schedules = complete_schedules;
    std::sort(sorted_schedules.begin(), sorted_schedules.end(),
        [](const auto& a, const auto& b) {
            return ranks_above(a.second, a.first, b.second, b.first); // Highest score first
        });
    
    // DEBUG: Print top schedule scores
    std::cout << "\n--- TOP SCHEDULE SCORES ---" << std::endl;
    int count = std::min(10, static_cast<int>(sorted_schedules.size()));
    for (int i = 0; i < count; i++) {
        std::cout << "Schedule #" << (i+1) << " score: " << sorted_schedules[i].second << std::endl;
    }
    std::cout << "-------------------------\n" << std::endl;
    
    std::vector<Schedule> diverse_schedules;
    diverse_schedules.push_back(sorted_schedules[0].first); // Always include top schedule
    
    // Calculate similarity between schedules
    auto calculate_similarity = [](const Schedule& a, const Schedule& b) -> float {
        float similarity = 0.0f;
        int matching_sections = 0;
        int total_sections = 0;
        
        // For each class in first schedule, find matching class in second schedule
        for (const auto& item_a : a) {
            for (const auto& item_b : b) {
                if (item_a.class_code == item_b.class_code) {
                    // Count matching sections
                    for (const auto& sec_a : item_a.sections) {
                        for (const auto& sec_b : item_b.sections) {
                            if (sec_a.get_section_number() == sec_b.get_section_number()) {
                                matching_sections++;
                            }
                        }
                        total_sections++;
                    }
                }
            }
        }
        
        return total_sections > 0 ? static_cast<float>(matching_sections) / total_sections : 0.0f;
    };
    
    // Track professors seen in schedules
    std::map<std::string, int> professor_frequency;
    for (const auto& schedule : diverse_schedules) {
        for (const auto& item : schedule) {
            for (const auto& section : item.sections) {
                const std::string prof = section.get_instructor();  // "A, B", or "" when TBA
                if (!prof.empty()) professor_frequency[prof]++;
            }
        }
    }
    
    // Greedy algorithm to select diverse schedules
    while (diverse_schedules.size() < count_to_return && 
           diverse_schedules.size() < sorted_schedules.size()) {
        
        float best_distance = -1.0f;
        int best_idx = -1;
        
        // Find schedule with maximum minimum distance to already selected schedules
        for (size_t i = 0; i < sorted_schedules.size(); i++) {
            const auto& candidate = sorted_schedules[i].first;
            
            // Skip if this schedule is already selected
            bool already_selected = false;
            for (const auto& sel : diverse_schedules) {
                // Compare schedules by their memory addresses
                if (std::addressof(sel) == std::addressof(candidate)) {
                    already_selected = true;
                    break;
                }
            }
            
            // Check more thoroughly if needed
            if (!already_selected) {
                for (const auto& sel : diverse_schedules) {
                    if (sel.size() == candidate.size()) {
                        bool identical = true;
                        for (size_t j = 0; j < sel.size(); j++) {
                            if (sel[j].class_code != candidate[j].class_code ||
                                sel[j].pkg_idx != candidate[j].pkg_idx) {
                                identical = false;
                                break;
                            }
                        }
                        if (identical) {
                            already_selected = true;
                            break;
                        }
                    }
                }
            }
            
            if (already_selected) continue;
            
            // Find minimum distance to any selected schedule
            float min_distance = std::numeric_limits<float>::max();
            for (const auto& sel : diverse_schedules) {
                float similarity = calculate_similarity(sel, candidate);
                float distance = 1.0f - similarity;
                min_distance = std::min(min_distance, distance);
            }
            
            // Calculate professor diversity bonus
            float professor_diversity_bonus = 0.0f;
            for (const auto& item : candidate) {
                for (const auto& section : item.sections) {
                    const std::string prof = section.get_instructor();
                    if (!prof.empty()) {
                        // Lower frequency means more diversity bonus
                        if (professor_frequency.count(prof) > 0) {
                            professor_diversity_bonus += 0.1f / (professor_frequency[prof] + 1);
                        } else {
                            professor_diversity_bonus += 0.1f;
                        }
                    }
                }
            }
            
            // Adjust distance with professor diversity bonus
            min_distance += professor_diversity_bonus;
            
            // If this schedule has better minimum distance
            if (min_distance > best_distance) {
                best_distance = min_distance;
                best_idx = i;
            }
        }
        
        if (best_idx >= 0) {
            diverse_schedules.push_back(sorted_schedules[best_idx].first);
            
            // Update professor frequency for the newly added schedule
            for (const auto& item : sorted_schedules[best_idx].first) {
                for (const auto& section : item.sections) {
                    const std::string prof = section.get_instructor();
                    if (!prof.empty()) professor_frequency[prof]++;
                }
            }
        } else {
            break; // No more diverse schedules found
        }
    }
    
    return diverse_schedules;
}

void ScheduleEvaluator::print_score_breakdown(
        const std::map<std::string,double>& parts,
        const Schedule& sched,
        std::ostream& out) const {
    out << "\n── Score breakdown ──\n";
    for (auto& [k,v] : parts)
        out << std::setw(12) << k << ": " << std::fixed
            << std::setprecision(2) << v << '\n';
    auto [st,et] = get_schedule_time_range(sched);
    out << "time span  : " << (st<0?"n/a":std::to_string(st))
        << " - "           << (et<0?"n/a":std::to_string(et))
        << "\n───────────────\n";
}
