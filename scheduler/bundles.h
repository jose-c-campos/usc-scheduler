// bundles.h
// One course's options ("bundles"): an anchor section, usually the lecture, plus one
// section of each other type the course has, such as a discussion, a lab or a quiz.
//
// Pure: no database. ScheduleGenerator::prepare_spot_options reads a course's sections
// and calls build_bundles, and the unit tests call it on hand-made courses
// (scheduler/tests/unit/bundles_test.cpp).
#pragma once

#include "section.h"
#include <iosfwd>
#include <vector>

// Every option of one course, from all of its sections. Each option lists the anchor
// first, then one partner per other type, in type order.
//
// Today's rules (claude/CPP_FIXES_HANDOFF.md §2.1; Phases 2 and 3 replace them):
// - Sections are grouped by exact type, alphabetically. Within a type they keep the
//   order they were given in, and so do the options built from them.
// - With exclude_full, full sections are dropped first.
// - The anchor type is the first non-empty type whose name contains "Lecture";
//   if there is none, the first type.
// - Each anchor takes one section of every other type. A partner qualifies when it has
//   no parent, or its parent is the anchor. An anchor left with no partner of some
//   type is discarded.
//
// If `log` is given, it gets one line per anchor and partner type, and one line for
// each discarded anchor (the lines the engine has always printed).
std::vector<std::vector<Section>> build_bundles(const std::vector<Section>& sections,
                                                bool exclude_full,
                                                std::ostream* log = nullptr);
