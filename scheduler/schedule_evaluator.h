#pragma once
#include "database.h"
#include "user_preferences.h"
#include "section.h"
#include "schedule_generator.h"
#include <vector>
#include <string>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <iostream>

// One professor's 0-20 from four parts, each 0-5: overall quality; course quality (the
// overall one when there's none); would-take-again (0-100% scaled to 0-5); 5 - difficulty.
// A part the database doesn't have is left out and the rest scaled to four (sum x 4 / count;
// Phase 1C): with every part known, their plain sum. std::nullopt when unrated, i.e.
// neither an overall nor a course-specific quality. Pure: no database.
std::optional<double> professor_value(const DatabaseConnection::ProfessorRating& rating);

// The professor part of a schedule's score, 0 to 40, from the ratings looked up for each
// section's instructors (one inner list per section that has any). Pure: no database.
// - A section counts once, at the average of its rated instructors (a co-taught section:
//   both; Phase 1C). A section with nobody rated is left out, never given a number.
// - The sections' 0-20 values are averaged, then doubled. No rated section: 0.
// With every part known this equals the old part-by-part average.
double professor_points(
    const std::vector<std::vector<DatabaseConnection::ProfessorRating>>& sections);
// The same, for one professor per section (one rating each).
double professor_points(const std::vector<DatabaseConnection::ProfessorRating>& ratings);

// Whether schedule a ranks above schedule b: the higher score first; on equal scores, the one
// whose class codes and section numbers, in order, come first. A total order, so the top 10
// and their order never depend on which scoring thread finished first (score ties are
// common: CHEM 105A's labs have no instructor, so its options often score the same).
bool ranks_above(double score_a, const Schedule& a, double score_b, const Schedule& b);

// The score students see, 0 to 10, from a schedule's full points (0 to 100): a flat curve
// that tops out at 10.0 from 60 points. Schedules are ranked by the full points (the sprint's
// Phase 1B); this only turns them into the number shown. It never decreases, so the list
// shown is still in descending order.
double display_score(double raw_points);

class ScheduleEvaluator {
public:
    explicit ScheduleEvaluator(std::shared_ptr<DatabaseConnection> db);

    /* plain (no cache) */
    double evaluate_schedule(const Schedule& sched,
                             const UserPreferences& prefs = {},
                             bool verbose = false);

    /* with a shared (thread‑local) professor‑rating cache. Every evaluate_* returns the full
       points, 0 to 100 (the ranking key); display_score() gives the number shown. */
    double evaluate_schedule_with_cache(
        const Schedule& sched,
        const UserPreferences& prefs,
        bool verbose,
        std::map<std::pair<std::string,std::string>,
                 DatabaseConnection::ProfessorRating>& cache);

    /* convenience – creates its own cache */
    double evaluate_schedule_with_cache(const Schedule& sched,
                                        const UserPreferences& prefs = {},
                                        bool verbose = false);

    std::map<std::string,double> get_score_breakdown(
        const Schedule& sched,
        const UserPreferences& prefs = {}) const;
        
    /* schedule diversity function */
    std::vector<Schedule> diversify_schedules(
        const std::vector<std::pair<Schedule, double>>& scored_schedules, 
        int count_to_return) const;

    /* helpers exposed for diagnostics */
    std::set<std::string> get_schedule_days_used(const Schedule& sched) const;
    std::pair<double,double> get_schedule_time_range(const Schedule& sched) const;
    void print_score_breakdown(const std::map<std::string,double>& parts,
                               const Schedule& sched,
                               std::ostream& out = std::cout) const;

private:
    std::shared_ptr<DatabaseConnection> db;

    /* internal helpers */
    std::tuple<double,double,double> get_section_time_info(const Section& s) const;
    double professor_bundle(const Schedule& s,
                            std::map<std::pair<std::string,std::string>,
                                     DatabaseConnection::ProfessorRating>* cache) const;
    double day_bundle(const Schedule& s,const UserPreferences& p) const;
    double time_bundle(const Schedule& s,const UserPreferences& p) const;
    double misc_bundle(const Schedule& s,const UserPreferences& p) const;
};
