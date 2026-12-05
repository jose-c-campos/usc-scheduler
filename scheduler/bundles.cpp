// bundles.cpp
#include "bundles.h"

#include <algorithm>
#include <map>
#include <ostream>
#include <string>
#include <utility>

std::vector<std::vector<Section>> build_bundles(const std::vector<Section>& sections,
                                                bool exclude_full,
                                                std::ostream* log) {
    // Group by exact type. std::map orders the types alphabetically.
    std::map<std::string, std::vector<Section>> by_type;
    for (const Section& s : sections) by_type[s.get_section_type()].push_back(s);
    // (type, its sections). Code below names a type from here, never from a group's first
    // section: exclude-full can empty a group, and reading [0] of an empty group was
    // undefined behaviour (it crashed sanitizer builds on BISC 220, BUAD 307, PHYS 135A).
    std::vector<std::pair<std::string, std::vector<Section>>> groups(
        std::make_move_iterator(by_type.begin()), std::make_move_iterator(by_type.end()));

    if (exclude_full) {
        for (auto& group : groups) {
            auto& members = group.second;
            members.erase(std::remove_if(members.begin(), members.end(),
                                         [](const Section& s) { return s.is_full(); }),
                          members.end());
        }
    }

    std::vector<std::vector<Section>> options;
    if (std::all_of(groups.begin(), groups.end(),
                    [](const auto& group) { return group.second.empty(); })) {
        return options;
    }

    // The anchor type: the first non-empty type containing "Lecture", else the first type.
    size_t anchor_g = 0;
    for (size_t gi = 0; gi < groups.size(); ++gi) {
        if (!groups[gi].second.empty() &&
            groups[gi].first.find("Lecture") != std::string::npos) {
            anchor_g = gi;
            break;
        }
    }
    if (groups[anchor_g].second.empty()) return options;

    for (const Section& anchor : groups[anchor_g].second) {
        // One list per other type: the sections that pair with this anchor.
        std::vector<std::vector<Section>> partners;
        bool discarded = false;
        for (size_t gi = 0; gi < groups.size(); ++gi) {
            if (gi == anchor_g) continue;
            const auto& [type, members] = groups[gi];
            std::vector<Section> paired;
            for (const Section& s : members) {
                const std::string parent = s.get_parent_section_number();
                if (parent.empty() || anchor.get_section_number().empty() ||
                    parent == anchor.get_section_number()) {
                    paired.push_back(s);
                }
            }

            if (log) {
                *log << "      anchor " << anchor.get_section_number()
                     << "   partner-type " << type
                     << "   before " << members.size()
                     << "   after "  << paired.size() << '\n';
            }
            if (paired.empty()) {  // nothing of this type pairs with the anchor
                if (log) {
                    *log << "      ✖ anchor " << anchor.get_section_number()
                         << " discarded – partner list empty\n";
                }
                discarded = true;
                break;
            }
            partners.push_back(std::move(paired));
        }
        if (discarded) continue;

        // Every combination: the anchor, then one section of each partner type.
        // An odometer over the lists, the first type turning fastest.
        std::vector<size_t> idx(partners.size(), 0);
        while (true) {
            std::vector<Section> option;
            option.reserve(1 + partners.size());
            option.push_back(anchor);
            for (size_t k = 0; k < partners.size(); ++k) option.push_back(partners[k][idx[k]]);
            options.push_back(std::move(option));

            size_t k = 0;
            for (; k < idx.size(); ++k) {
                if (++idx[k] < partners[k].size()) break;
                idx[k] = 0;
            }
            if (k == idx.size()) break;  // every combination emitted
        }
    }
    return options;
}
