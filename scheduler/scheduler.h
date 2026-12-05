#pragma once
#include "database.h"
#include "schedule_generator.h"
#include "schedule_evaluator.h"
#include "user_preferences.h"
#include <vector>
#include <string>
#include <map>
#include <memory>
#include <future>
#include <queue>
#include <utility>

// Waits for every task, then rethrows the first one's exception, if any. Waiting for all
// of them first means no task still runs when the caller unwinds. future.wait() alone never
// rethrows: a scoring thread that failed used to leave its share of schedules unscored,
// silently. Now the search fails with a JSON error (main.cpp).
void wait_all_then_rethrow(std::vector<std::future<void>>& tasks);

// The best `capacity` scored schedules offered so far, ranked by ranks_above
// (schedule_evaluator.h). Because that's a total order, the result doesn't depend on the
// order schedules are offered in, that is, on which scoring thread reaches the lock first.
// Not thread-safe: the caller locks.
class TopSchedules {
public:
    explicit TopSchedules(size_t capacity) : capacity_(capacity) {}
    void offer(double score, const Schedule& schedule);
    // {schedule, score}, best first. Empties the collector.
    std::vector<std::pair<Schedule, double>> take_best_first();

private:
    using Scored = std::pair<double, Schedule>;
    // Keeps the worst kept schedule on top of the heap, ready to be replaced.
    struct WorstOnTop {
        bool operator()(const Scored& a, const Scored& b) const {
            return ranks_above(a.first, a.second, b.first, b.second);
        }
    };
    size_t capacity_;
    std::priority_queue<Scored, std::vector<Scored>, WorstOnTop> heap_;
};

// Schedule is now defined in schedule_generator.h
// using Schedule = std::vector<ScheduleItem>;

class Scheduler {
public:
    // verbose: print every schedule's score detail (--verbose). Off for the API: each line
    // printed reaches the student's browser.
    Scheduler(std::shared_ptr<DatabaseConnection> db, bool silent_mode = false, bool verbose = false);
    
    // Main entry point - build optimal schedules
    std::vector<std::pair<Schedule, double>> build_schedule(
        const std::vector<std::vector<std::string>>& class_spots,
        const UserPreferences& user_prefs = UserPreferences(),
        int top_n = 10,
        bool silent = false); // Add this parameter
    
    // Get detailed scoring breakdown for a schedule
    std::map<std::string, double> get_schedule_score_breakdown(
        const Schedule& schedule,
        const UserPreferences& user_prefs = UserPreferences());
    
    // Print a schedule in human-readable format
    void print_schedule(const Schedule& schedule, bool include_scores = false) const;

private:
    std::shared_ptr<DatabaseConnection> db_;
    bool silent_mode_; // Add this flag
    bool verbose_;
    ScheduleGenerator generator;
    ScheduleEvaluator evaluator;
};