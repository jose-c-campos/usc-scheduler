// Unit tests for repeatable rankings (Phase 1 step 3): ranks_above, TopSchedules and
// diversify_schedules' order. No database.
//
// Score ties are common, and scoring runs on several threads. The top 10, and their order,
// must not depend on which thread reaches the shared top-10 first.
#include <gtest/gtest.h>

#include <algorithm>
#include <map>
#include <random>
#include <string>
#include <vector>

#include "schedule_evaluator.h"
#include "scheduler.h"

namespace {

Section numbered(std::string number) {
    return Section("Lecture", {"{Mon}"}, {"9:00 am", "9:50 am"}, "", 0, 10, /*instructors=*/{}, std::move(number));
}

// One item per {class code, section numbers}. Each distinct option of a course gets its own
// pkg_idx, as in a real run: diversify_schedules tells schedules apart by pkg_idx.
Schedule schedule(std::vector<std::pair<std::string, std::vector<std::string>>> items) {
    static std::map<std::pair<std::string, std::vector<std::string>>, int> option_index;
    Schedule s;
    int spot = 0;
    for (auto& [code, numbers] : items) {
        const auto key = std::make_pair(code, numbers);
        const auto found = option_index.find(key);
        const int pkg_idx = found != option_index.end()
                                ? found->second
                                : (option_index[key] = static_cast<int>(option_index.size()));
        std::vector<Section> sections;
        for (auto& n : numbers) sections.push_back(numbered(n));
        s.emplace_back(spot++, code, pkg_idx, std::move(sections));
    }
    return s;
}

std::vector<std::string> numbers_of(const Schedule& s) {
    std::vector<std::string> out;
    for (const auto& item : s) {
        out.push_back(item.class_code);
        for (const auto& sec : item.sections) out.push_back(sec.get_section_number());
    }
    return out;
}

TEST(RanksAbove, HigherScoreFirst) {
    const Schedule a = schedule({{"CHEM 105A", {"17219", "17221", "17241"}}});
    const Schedule b = schedule({{"CHEM 105A", {"17218", "17220", "17230"}}});
    EXPECT_TRUE(ranks_above(9.1, a, 8.8, b));
    EXPECT_FALSE(ranks_above(8.8, b, 9.1, a));
}

TEST(RanksAbove, EqualScoresGoToTheEarlierClassCodesAndSectionNumbers) {
    const Schedule a = schedule({{"CHEM 105A", {"17218", "17220", "17230"}}});
    const Schedule b = schedule({{"CHEM 105A", {"17218", "17220", "17231"}}});
    const Schedule c = schedule({{"CSCI 170", {"30108"}}});
    EXPECT_TRUE(ranks_above(8.8, a, 8.8, b));
    EXPECT_FALSE(ranks_above(8.8, b, 8.8, a));
    EXPECT_TRUE(ranks_above(8.8, a, 8.8, c));  // "CHEM 105A" before "CSCI 170"
    EXPECT_FALSE(ranks_above(8.8, a, 8.8, a));  // strict: a schedule doesn't outrank itself
}

// 60 schedules over two courses, with only three distinct scores: many ties.
std::vector<std::pair<double, Schedule>> tied_schedules() {
    std::vector<std::pair<double, Schedule>> all;
    const double scores[] = {8.8, 9.1, 8.6};
    for (int lab = 0; lab < 20; ++lab)
        for (int lecture = 0; lecture < 3; ++lecture)
            all.emplace_back(scores[(lab + lecture) % 3],
                             schedule({{"CHEM 105A", {"1721" + std::to_string(8 + lecture),
                                                      "172" + std::to_string(30 + lab)}},
                                       {"CSCI 170", {"30108"}}}));
    return all;
}

std::vector<std::vector<std::string>> top_ten_in_order(std::vector<std::pair<double, Schedule>> arrivals) {
    TopSchedules top(10);
    for (const auto& [score, s] : arrivals) top.offer(score, s);
    std::vector<std::vector<std::string>> out;
    for (const auto& [s, score] : top.take_best_first()) {
        auto row = numbers_of(s);
        row.insert(row.begin(), std::to_string(score));
        out.push_back(row);
    }
    return out;
}

TEST(TopSchedules, SameTopTenWhateverTheOrderSchedulesArrive) {
    auto all = tied_schedules();
    const auto first = top_ten_in_order(all);
    ASSERT_EQ(first.size(), 10u);

    std::mt19937 rng(20261204);
    for (int round = 0; round < 25; ++round) {
        std::shuffle(all.begin(), all.end(), rng);
        EXPECT_EQ(top_ten_in_order(all), first) << "arrival order " << round;
    }

    // And it is the first 10 of the whole list in ranks_above order.
    std::sort(all.begin(), all.end(), [](const auto& a, const auto& b) {
        return ranks_above(a.first, a.second, b.first, b.second);
    });
    all.resize(10);
    EXPECT_EQ(top_ten_in_order(all), first);
}

TEST(TopSchedules, KeepsAtMostItsCapacity) {
    auto all = tied_schedules();
    TopSchedules three(3), none(0);
    for (const auto& [score, s] : all) {
        three.offer(score, s);
        none.offer(score, s);
    }
    const auto best = three.take_best_first();
    ASSERT_EQ(best.size(), 3u);
    EXPECT_GE(best[0].second, best[1].second);
    EXPECT_GE(best[1].second, best[2].second);
    EXPECT_TRUE(none.take_best_first().empty());
}

TEST(DiversifySchedules, SameAnswerWhateverTheInputOrder) {
    // diversify_schedules only works on more schedules than it returns; give it 30.
    auto all = tied_schedules();
    all.resize(30);
    const ScheduleEvaluator evaluator(/*db=*/nullptr);  // it never queries the database
    auto run = [&](std::vector<std::pair<double, Schedule>> scored) {
        std::vector<std::pair<Schedule, double>> input;
        for (auto& [score, s] : scored) input.emplace_back(s, score);
        std::vector<std::vector<std::string>> out;
        for (const auto& s : evaluator.diversify_schedules(input, 10)) out.push_back(numbers_of(s));
        return out;
    };
    const auto first = run(all);
    ASSERT_EQ(first.size(), 10u);
    std::mt19937 rng(7);
    for (int round = 0; round < 10; ++round) {
        std::shuffle(all.begin(), all.end(), rng);
        EXPECT_EQ(run(all), first) << "input order " << round;
    }
}

}  // namespace
