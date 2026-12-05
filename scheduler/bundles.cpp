// bundles.cpp
#include "bundles.h"

#include <algorithm>
#include <sstream>

bool is_lecture_like(const std::string& type) {
    return type.find("Lecture") != std::string::npos;
}

namespace {

// The types a combined format contains: "Lecture/Discussion" -> {Lecture, Discussion}.
std::set<std::string> parts_of(const std::string& type) {
    std::set<std::string> parts;
    std::istringstream in(type);
    std::string part;
    while (std::getline(in, part, '/')) parts.insert(part);
    return parts;
}

// Partners pair with an anchor through the scraper's parent link: a section with no parent
// goes with every anchor, one with a parent only with that anchor.
bool pairs_with(const Section& anchor, const Section& partner) {
    const std::string parent = partner.get_parent_section_number();
    return parent.empty() || anchor.get_section_number().empty() ||
           parent == anchor.get_section_number();
}

}  // namespace

FormatNeeds format_needs(const std::set<std::string>& course_types) {
    FormatNeeds needs;
    std::vector<std::string> partner_types;  // alphabetical, as std::set gives them
    for (const std::string& type : course_types) {
        if (!is_lecture_like(type)) partner_types.push_back(type);
    }
    for (const std::string& type : course_types) {
        if (!is_lecture_like(type)) continue;
        const std::set<std::string> contained = parts_of(type);
        std::vector<std::string>& needed = needs[type];
        for (const std::string& partner : partner_types) {
            if (!contained.count(partner)) needed.push_back(partner);
        }
    }
    if (needs.empty() && !course_types.empty()) {
        // No lecture-like type: anchor on the first type, which needs every other one.
        const std::string& first = *course_types.begin();
        needs[first] = std::vector<std::string>(std::next(course_types.begin()),
                                                course_types.end());
    }
    return needs;
}

bool option_is_complete(const std::vector<Section>& option, const FormatNeeds& needs) {
    if (option.empty()) return false;
    const auto format = needs.find(option.front().get_section_type());
    if (format == needs.end()) return false;  // its anchor isn't one of the course's formats
    const std::vector<std::string>& needed = format->second;
    if (option.size() != 1 + needed.size()) return false;
    // The needed types are distinct and there are as many partners as types, so each
    // type found once means each type exactly once.
    for (const std::string& type : needed) {
        if (std::none_of(option.begin() + 1, option.end(),
                         [&](const Section& s) { return s.get_section_type() == type; })) {
            return false;
        }
    }
    return true;
}

std::string describe_bundles(const std::string& course, const BundleReport& report) {
    std::ostringstream line;
    line << "[Bundles] " << course << ": " << report.options
         << (report.options == 1 ? " option" : " options") << " from " << report.anchors
         << (report.anchors == 1 ? " lecture" : " lectures");
    if (report.full_anchors > 0) line << " (" << report.full_anchors << " full)";
    if (!report.no_option.empty()) {
        line << "; no option for";
        for (size_t i = 0; i < report.no_option.size(); ++i) {
            line << (i > 0 ? ", " : " ") << report.no_option[i].first << " ("
                 << report.no_option[i].second << ")";
        }
    }
    if (report.clashing > 0) {
        line << "; " << report.clashing << " clashing combination"
             << (report.clashing == 1 ? "" : "s") << " dropped";
    }
    return line.str();
}

std::vector<std::vector<Section>> build_bundles(const std::vector<Section>& sections,
                                                bool exclude_full,
                                                BundleReport* report) {
    BundleReport unused;
    BundleReport& r = report ? *report : unused;
    r = BundleReport{};

    std::vector<const Section*> sorted;
    sorted.reserve(sections.size());
    for (const Section& s : sections) sorted.push_back(&s);
    std::stable_sort(sorted.begin(), sorted.end(), [](const Section* a, const Section* b) {
        return a->get_section_number() < b->get_section_number();
    });

    std::set<std::string> types;
    for (const Section* s : sorted) types.insert(s->get_section_type());
    const FormatNeeds needs = format_needs(types);

    std::vector<std::vector<Section>> options;
    for (const Section* anchor : sorted) {
        const auto format = needs.find(anchor->get_section_type());
        if (format == needs.end()) continue;  // a partner type
        ++r.anchors;
        if (exclude_full && anchor->is_full()) {
            ++r.full_anchors;
            continue;
        }

        // One list per needed type: the sections that pair with this anchor.
        std::vector<std::vector<const Section*>> partners;
        const std::string* missing = nullptr;  // a needed type nothing pairs with
        for (const std::string& type : format->second) {
            std::vector<const Section*> paired;
            for (const Section* s : sorted) {
                if (s->get_section_type() != type || !pairs_with(*anchor, *s)) continue;
                if (exclude_full && s->is_full()) continue;
                paired.push_back(s);
            }
            if (paired.empty()) {
                missing = &type;
                break;
            }
            partners.push_back(std::move(paired));
        }
        if (missing) {
            r.no_option.emplace_back(anchor->get_section_number(), "no " + *missing);
            continue;
        }

        // Every combination: the anchor, then one section of each needed type, unless two
        // of its sections overlap. An odometer over the lists, the first type turning fastest.
        const size_t built_before = options.size();
        std::vector<const Section*> combination(1 + partners.size());
        combination[0] = anchor;
        std::vector<size_t> idx(partners.size(), 0);
        while (true) {
            for (size_t k = 0; k < partners.size(); ++k) combination[k + 1] = partners[k][idx[k]];
            bool clash = false;
            for (size_t i = 0; i < combination.size() && !clash; ++i)
                for (size_t j = i + 1; j < combination.size() && !clash; ++j)
                    clash = sections_conflict(*combination[i], *combination[j]);
            if (clash) {
                ++r.clashing;
            } else {
                std::vector<Section> option;
                option.reserve(combination.size());
                for (const Section* s : combination) option.push_back(*s);
                options.push_back(std::move(option));
            }

            size_t k = 0;
            for (; k < idx.size(); ++k) {
                if (++idx[k] < partners[k].size()) break;
                idx[k] = 0;
            }
            if (k == idx.size()) break;  // every combination tried
        }
        if (options.size() == built_before) {
            r.no_option.emplace_back(anchor->get_section_number(), "every combination clashes");
        }
    }
    r.options = options.size();
    return options;
}
