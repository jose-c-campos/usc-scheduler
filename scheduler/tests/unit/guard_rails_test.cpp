// Unit tests for the Phase 1 guard rails (CPP_FIXES_HANDOFF.md §4.3 step 5). No database.
// - A scoring thread's error fails the search instead of leaving schedules unscored.
// - A NULL seat count doesn't throw: an unknown capacity is never full.
// (The emptied-group guard is in bundles_test.cpp; the empty --json search is a CTest on
// the binary itself, in CMakeLists.txt.)
#include <gtest/gtest.h>

#include <atomic>
#include <chrono>
#include <future>
#include <stdexcept>
#include <thread>
#include <vector>

#include "bundles.h"
#include "scheduler.h"
#include "section.h"

namespace {

TEST(WaitAllThenRethrow, RethrowsAFailedTaskAfterEveryTaskFinishes) {
    std::atomic<bool> slow_task_finished{false};
    std::vector<std::future<void>> tasks;
    tasks.push_back(std::async(std::launch::async, [] {
        throw std::runtime_error("Database connection is not available");
    }));
    tasks.push_back(std::async(std::launch::async, [&] {
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
        slow_task_finished = true;
    }));
    try {
        wait_all_then_rethrow(tasks);
        FAIL() << "the failed task's error was swallowed";
    } catch (const std::runtime_error& e) {
        EXPECT_STREQ(e.what(), "Database connection is not available");
    }
    EXPECT_TRUE(slow_task_finished);  // nothing still running when the error surfaces
}

TEST(WaitAllThenRethrow, ReturnsWhenEveryTaskSucceeds) {
    std::atomic<int> done{0};
    std::vector<std::future<void>> tasks;
    for (int i = 0; i < 4; ++i) tasks.push_back(std::async(std::launch::async, [&] { ++done; }));
    EXPECT_NO_THROW(wait_all_then_rethrow(tasks));
    EXPECT_EQ(done, 4);
}

// No meeting time (TBA), so these sections never clash: the tests here are about seats.
Section with_seats(std::string number, int registered, int seats, std::string type = "Lecture") {
    return Section(std::move(type), {}, {"", ""}, "", registered, seats, /*instructors=*/{}, std::move(number));
}

TEST(Section, FullWhenEveryKnownSeatIsTaken) {
    EXPECT_FALSE(with_seats("a", 9, 10).is_full());
    EXPECT_TRUE(with_seats("b", 10, 10).is_full());
    EXPECT_TRUE(with_seats("c", 11, 10).is_full());  // over-enrolled
    EXPECT_TRUE(with_seats("d", 0, 0).is_full());    // a 0-seat section takes nobody
}

TEST(Section, UnknownCapacityIsNeverFull) {
    constexpr int unknown = Section::kUnknownCount;
    EXPECT_FALSE(with_seats("a", 30, unknown).is_full());
    EXPECT_FALSE(with_seats("b", unknown, unknown).is_full());
    EXPECT_FALSE(with_seats("c", unknown, 10).is_full());  // unknown enrolment counts as 0
    EXPECT_TRUE(with_seats("d", unknown, 0).is_full());
}

TEST(BuildBundles, ExcludeFullKeepsSectionsWithUnknownCapacity) {
    const std::vector<Section> course = {
        with_seats("unknown", 12, Section::kUnknownCount), with_seats("full", 10, 10),
        with_seats("lab", Section::kUnknownCount, 20, "Lab")};
    const auto options = build_bundles(course, /*exclude_full=*/true);
    ASSERT_EQ(options.size(), 1u);
    EXPECT_EQ(options[0][0].get_section_number(), "unknown");
    EXPECT_EQ(options[0][1].get_section_number(), "lab");
}

}  // namespace
