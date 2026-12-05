#pragma once
#include "database.h"
#include "user_preferences.h"
#include "section.h"
#include "schedule_generator.h"
#include <vector>
#include <string>
#include <map>
#include <memory>
#include <set>
#include <iostream>

// The professor part of a schedule's score, 0 to 40, from the ratings looked up for its
// sections' instructors (one entry per section that has an instructor). Pure: no database.
// - An entry with neither an overall nor a course-specific quality is unrated and left out.
// - The rest are averaged part by part: overall quality; course quality (the overall one
//   when there's none); would-take-again, 0-100% scaled to 0-5; and difficulty, inverted as
//   5 minus it. The four averages are summed (0-20), then doubled.
// - No rated entry: 0.
double professor_points(const std::vector<DatabaseConnection::ProfessorRating>& ratings);

// Whether schedule a ranks above schedule b: the higher score first; on equal scores, the one
// whose class codes and section numbers, in order, come first. A total order, so the top 10
// and their order never depend on which scoring thread finished first (score ties are
// common: CHEM 105A's labs have no instructor, so its options often score the same).
bool ranks_above(double score_a, const Schedule& a, double score_b, const Schedule& b);

class ScheduleEvaluator {
public:
    explicit ScheduleEvaluator(std::shared_ptr<DatabaseConnection> db);

    /* plain (no cache) */
    double evaluate_schedule(const Schedule& sched,
                             const UserPreferences& prefs = {},
                             bool verbose = false);

    /* with a shared (thread‑local) professor‑rating cache */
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
