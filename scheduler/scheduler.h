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

// Waits for every task, then rethrows the first one's exception, if any. Waiting for all
// of them first means no task still runs when the caller unwinds. future.wait() alone never
// rethrows: a scoring thread that failed used to leave its share of schedules unscored,
// silently. Now the search fails with a JSON error (main.cpp).
void wait_all_then_rethrow(std::vector<std::future<void>>& tasks);

// Schedule is now defined in schedule_generator.h
// using Schedule = std::vector<ScheduleItem>;

class Scheduler {
public:
    Scheduler(std::shared_ptr<DatabaseConnection> db, bool silent_mode = false);
    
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
    ScheduleGenerator generator;
    ScheduleEvaluator evaluator;
};