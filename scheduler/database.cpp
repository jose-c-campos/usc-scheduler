#include "database.h"
#include <iostream>
#include <sstream>
#include <libpq-fe.h>
#include <algorithm>
#include <set>

DatabaseConnection::DatabaseConnection(std::string db_name, std::string user, 
                                      std::string password, std::string host, 
                                      int port, std::string semester)
    : db_name_(db_name), user_(user), password_(password), 
      host_(host), port_(port), semester_(semester) {
    // Construct connection string
    std::stringstream conninfo;
    conninfo << "dbname=" << db_name_
             << " user=" << user_
             << " password=" << password_
             << " host=" << host_
             << " port=" << port_;
    
    // Establish connection
    conn = PQconnectdb(conninfo.str().c_str());
    
    // Check connection status
    if (PQstatus(conn) != CONNECTION_OK) {
        std::cerr << "Connection to database failed: " 
                  << PQerrorMessage(conn) << std::endl;
        PQfinish(conn);
        conn = nullptr;
    }
}

DatabaseConnection::~DatabaseConnection() {
    if (conn) {
        PQfinish(conn);
        conn = nullptr;
    }
}

void DatabaseConnection::check_connection() const {
    if (!conn || PQstatus(conn) != CONNECTION_OK) {
        throw std::runtime_error("Database connection is not available");
    }
}

std::string DatabaseConnection::get_last_error() const {
    if (!conn) {
        return "No database connection";
    }
    return PQerrorMessage(conn);
}

bool DatabaseConnection::execute_query(const std::string& query, 
                                     const std::vector<std::string>& params) {
    check_connection();
    
    // Convert parameters to C-style array
    std::vector<const char*> c_params;
    for (const auto& param : params) {
        c_params.push_back(param.c_str());
    }
    
    // Execute query
    PGresult* result = PQexecParams(
        conn,
        query.c_str(),
        static_cast<int>(params.size()),
        nullptr,  // Use default parameter types (text)
        c_params.data(),  // This is now const char* const*
        nullptr,  // All parameters in text format
        nullptr,  // All results in text format
        0         // No binary results
    );
    
    // Check result
    if (PQresultStatus(result) != PGRES_TUPLES_OK && 
        PQresultStatus(result) != PGRES_COMMAND_OK) {
        std::cerr << "Query execution failed: " << PQerrorMessage(conn) << std::endl;
        PQclear(result);
        return false;
    }
    
    PQclear(result);
    return true;
}

std::vector<Section> DatabaseConnection::query_sections_from_db(const std::string& class_code) {
    std::vector<Section> sections;
    
    check_connection();
    
    // bundle_key is USC's link letter, which says which sections pair (bundles.h). The
    // scraper's parent link (parent_section_id) can name only one lecture, so pairing
    // doesn't use it any more.
    // The two arrays come as plain lists, so Postgres does the unquoting (Phase 1C): the
    // days joined with ',', the instructors with the unit separator '\x1f', which no name
    // contains (0 of 9,750 Spring 2027 sections hold a comma, brace, quote or control
    // character). Read as array text, co-taught names came out as A","B.
    const char* query = "SELECT s.type, array_to_string(s.days_of_week, ','), s.start_time, s.end_time, "
                       "s.location, s.num_students_enrolled, s.num_seats, "
                       "array_to_string(s.instructors, E'\\x1f'), s.section_number, "
                       "NULLIF(s.bundle_key, '') AS link_letter "
                       "FROM sections s "
                       "JOIN courses c ON s.course_id = c.id "
                       "WHERE c.code = $1 AND c.semester = $2";
    
    std::vector<std::string> params = {class_code, semester_};
    
    // Convert std::string params to C-style char* array
    std::vector<const char*> c_params;
    for (const auto& param : params) {
        c_params.push_back(param.c_str());
    }
    
    PGresult* result = PQexecParams(
        conn, 
        query, 
        2,  // two parameters
        nullptr, 
        c_params.data(),  // Use c_params.data() instead of params.data()
        nullptr, 
        nullptr, 
        0
    );
    
    if (PQresultStatus(result) != PGRES_TUPLES_OK) {
        std::cerr << "Failed to get sections: " << PQerrorMessage(conn) << std::endl;
        PQclear(result);
        return sections;
    }
    
    // Process results
    int rows = PQntuples(result);
    for (int i = 0; i < rows; i++) {
        // Extract fields
        std::string section_type = PQgetvalue(result, i, 0);
        std::string meeting_days_str = PQgetvalue(result, i, 1);
        std::string start_time = PQgetvalue(result, i, 2);
        std::string end_time = PQgetvalue(result, i, 3);
        std::string location = PQgetvalue(result, i, 4);
        // A NULL count is unknown. std::stoi("") used to throw here, failing the search.
        int registered = PQgetisnull(result, i, 5) ? Section::kUnknownCount
                                                   : std::stoi(PQgetvalue(result, i, 5));
        int seats = PQgetisnull(result, i, 6) ? Section::kUnknownCount
                                              : std::stoi(PQgetvalue(result, i, 6));
        // NULL (no array) reads as "": no instructors (TBA), no days.
        std::vector<std::string> instructors = split_list(PQgetvalue(result, i, 7), '\x1f');
        std::string section_number = PQgetvalue(result, i, 8);
        std::string link_letter = PQgetisnull(result, i, 9) ? "" : PQgetvalue(result, i, 9);

        sections.emplace_back(
            section_type,
            split_list(meeting_days_str, ','),
            std::make_pair(start_time, end_time),
            location,
            registered,
            seats,
            std::move(instructors),
            section_number,
            link_letter
        );
    }
    
    PQclear(result);
    return sections;
}

std::vector<std::vector<Section>> DatabaseConnection::find_sections_for_class(
    const std::string& class_code) {
    
    std::vector<Section> all_sections = query_sections_from_db(class_code);
    std::vector<std::vector<Section>> result;
    
    // Group sections by type (lecture, lab, discussion, etc.)
    std::map<std::string, std::vector<Section>> sections_by_type;
    for (const auto& section : all_sections) {
        sections_by_type[section.get_section_type()].push_back(section);
    }
    
    // Return the sections properly grouped by type
    for (const auto& [type, type_sections] : sections_by_type) {
        result.push_back(type_sections);
    }
    
    return result;
}

namespace {
// A NUMERIC cell, or std::nullopt for NULL (Phase 1C: never read a missing value as 0).
std::optional<double> nullable_number(PGresult* res, int row, int col) {
    if (PQgetisnull(res, row, col)) return std::nullopt;
    return std::stod(PQgetvalue(res, row, col));
}
}  // namespace

DatabaseConnection::ProfessorRating DatabaseConnection::get_professor_ratings(
    const std::string& professor_name, const std::string& course_code) {
        
        ProfessorRating r{};                      // every part unknown
         std::string name = professor_name;    

        // One instructor's name, clean since Phase 1C (the section query unquotes the array).
        if (name.empty()) return r;               // nothing to look up

        check_connection();

        /* 1️⃣  try course‑specific first  ------------------------------------ */
        {
            const char* qry = R"SQL(
            SELECT
                   pcr.avg_quality              ,
                   pcr.avg_difficulty           ,
                   p.would_take_again_percent   ,
                   p.avg_rating                 ,
                   p.avg_difficulty
            FROM   professors            p
            JOIN   prof_course_ratings   pcr
                   ON p.id = pcr.professor_id
            /* ── canonical compare: strip every non‑alphanumeric char ── */
            WHERE  lower(regexp_replace(p.name         ,'[^A-Za-z0-9]','','g'))
                   = lower(regexp_replace($1           ,'[^A-Za-z0-9]','','g'))
              AND  lower(regexp_replace(pcr.course_code,'[^A-Za-z0-9]','','g'))
                   = lower(regexp_replace($2           ,'[^A-Za-z0-9]','','g'))
            ORDER BY pcr.num_reviews DESC
            LIMIT 1)SQL";

            std::string course = course_code;        // no % wild‑cards!
            const char* vals[2] = { name.c_str(), course.c_str() };

            PGresult* res = PQexecParams(conn, qry, 2, nullptr, vals,
                                         nullptr, nullptr, 0);

            if (PQresultStatus(res)==PGRES_TUPLES_OK && PQntuples(res)==1) {
                r.course_specific_quality    = nullable_number(res,0,0);
                r.course_specific_difficulty = nullable_number(res,0,1);
                r.would_take_again           = nullable_number(res,0,2);
                r.quality                    = nullable_number(res,0,3);
                r.difficulty                 = nullable_number(res,0,4);
                PQclear(res);
                return r;                           // got the best data
            }
            PQclear(res);
        }

        /* 2️⃣  fall back to professor‑wide numbers  -------------------------- */
        // The same name, case, spaces and punctuation ignored ("T.J. Wong" = "TJ Wong"); the
        // exact spelling first, then a rated row, then the oldest: the ratings route's rule
        // (server.js OVERALL_RATING_SQL), so the ranking and the cards agree on who's rated.
        // Never a substring (Phase 1C): ILIKE '%name%' with no order gave a name inside a
        // longer one that row's rating ("Instructor 40" took "Instructor 400"'s; on prod,
        // Hao Ji, Linda Ko, Yi Qi), and would lend a name the RMP cleanse blanked a stranger's.
        {
            const char* qry = R"SQL(
            SELECT avg_rating, avg_difficulty, would_take_again_percent
            FROM   professors p
            WHERE  lower(regexp_replace(p.name, '[^A-Za-z0-9]', '', 'g'))
                   = lower(regexp_replace($1,   '[^A-Za-z0-9]', '', 'g'))
            ORDER BY (p.name = $1) DESC, (p.avg_rating IS NOT NULL) DESC, p.id
            LIMIT 1)SQL";
            const char* val[1] = { name.c_str() };

            PGresult* res = PQexecParams(conn, qry, 1, nullptr, val,
                                        nullptr, nullptr, 0);

            if (PQresultStatus(res)==PGRES_TUPLES_OK && PQntuples(res)==1) {
                r.quality          = nullable_number(res,0,0);
                r.difficulty       = nullable_number(res,0,1);
                r.would_take_again = nullable_number(res,0,2);
            }
            PQclear(res);
        }

        /* 3️⃣  nothing in DB → every part unknown (never a made-up number) -- */
        return r;
    
    // For debugging, output what's being queried
    // std::cerr << "Querying ratings for professor: " << professor_name 
    //           << " in course: " << course_code << std::endl;
    
    // // If professor name contains quotes or braces, clean it
    // std::string clean_name = professor_name;
    // if (!clean_name.empty() && clean_name.front() == '{' && clean_name.back() == '}') {
    //     clean_name = clean_name.substr(1, clean_name.size() - 2);
    // }
    
    // // Remove any quotes if present
    // if (!clean_name.empty() && clean_name.front() == '"' && clean_name.back() == '"') {
    //     clean_name = clean_name.substr(1, clean_name.size() - 2);
    // }
    
    // // Empty name check
    // if (clean_name.empty()) {
    //     return {0.0, 0.0, 0.0};
    // }
    
    // ProfessorRating ratings = {0.0, 0.0, 0.0}; // Default ratings
    
    // try {
    //     check_connection();
        
    //     // First try to get course-specific ratings
    //     std::string query = 
    //         "SELECT pcr.avg_quality, pcr.avg_difficulty, p.would_take_again_percent "
    //         "FROM professors p "
    //         "JOIN prof_course_ratings pcr ON p.id = pcr.professor_id "
    //         "WHERE p.name ILIKE $1 AND pcr.course_code ILIKE $2 "
    //         "ORDER BY pcr.num_reviews DESC LIMIT 1";
            
    //     // Create persistent strings to hold the query parameters
    //     std::string clean_name_param = "%" + clean_name + "%";
    //     std::string course_code_param = "%" + course_code + "%";
            
    //     const char* param_values[2] = {
    //         clean_name_param.c_str(),
    //         course_code_param.c_str()
    //     };
        
    //     PGresult* result = PQexecParams(
    //         conn, 
    //         query.c_str(), 
    //         2,  // Two parameters
    //         nullptr, 
    //         param_values,
    //         nullptr, 
    //         nullptr, 
    //         0
    //     );
        
    //     // If course-specific ratings found
    //     if (PQresultStatus(result) == PGRES_TUPLES_OK && PQntuples(result) > 0) {
    //         // Get course-specific ratings
    //         if (!PQgetisnull(result, 0, 0))
    //             ratings.quality = std::stod(PQgetvalue(result, 0, 0));
            
    //         if (!PQgetisnull(result, 0, 1))
    //             ratings.difficulty = std::stod(PQgetvalue(result, 0, 1));
            
    //         if (!PQgetisnull(result, 0, 2))
    //             ratings.would_take_again = std::stod(PQgetvalue(result, 0, 2));
                
    //         PQclear(result);
    //         return ratings;
    //     }
        
    //     PQclear(result);
        
    //     // If no course-specific ratings, get overall professor ratings
    //     query = 
    //         "SELECT avg_rating, avg_difficulty, would_take_again_percent "
    //         "FROM professors "
    //         "WHERE name ILIKE $1 "
    //         "LIMIT 1";
            
    //     // Create a persistent string for this parameter too
    //     std::string prof_name_param = "%" + clean_name + "%";

    //     const char* prof_param_values[1] = {
    //         prof_name_param.c_str()
    //     };
        
    //     result = PQexecParams(
    //         conn, 
    //         query.c_str(), 
    //         1,  // One parameter
    //         nullptr, 
    //         prof_param_values,
    //         nullptr, 
    //         nullptr, 
    //         0
    //     );
        
    //     if (PQresultStatus(result) == PGRES_TUPLES_OK && PQntuples(result) > 0) {
    //         // Get overall ratings
    //         if (!PQgetisnull(result, 0, 0))
    //             ratings.quality = std::stod(PQgetvalue(result, 0, 0));
            
    //         if (!PQgetisnull(result, 0, 1))
    //             ratings.difficulty = std::stod(PQgetvalue(result, 0, 1));
            
    //         if (!PQgetisnull(result, 0, 2))
    //             ratings.would_take_again = std::stod(PQgetvalue(result, 0, 2));
    //     }
        
    //     PQclear(result);
        
    //     // If all values are still 0.0, use default fallback ratings
    //     if (ratings.quality == 0.0 && ratings.difficulty == 0.0 && ratings.would_take_again == 0.0) {
    //         // Fall back to mock data for well-known professors
    //         if (clean_name.find("Cameron Egan") != std::string::npos) {
    //             return {4.5, 2.8, 95.0};
    //         } else if (clean_name.find("Andrew Goodney") != std::string::npos) {
    //             return {4.2, 3.1, 88.0};
    //         } else if (clean_name.find("Jesus Fuentes") != std::string::npos) {
    //             return {3.8, 3.0, 75.0};
    //         } else {
    //             // For all other professors, return slightly random but reasonable ratings
    //             return {3.5 + (std::rand() % 10) / 10.0, 
    //                     2.8 + (std::rand() % 14) / 10.0, 
    //                     70.0 + std::rand() % 20};
    //         }
    //     }
    // }
    // catch (const std::exception& e) {
    //     std::cerr << "Error querying professor ratings: " << e.what() << std::endl;
    //     // Fall back to mock data
    //     if (clean_name.find("Cameron Egan") != std::string::npos) {
    //         return {4.5, 2.8, 95.0};
    //     } else if (clean_name.find("Andrew Goodney") != std::string::npos) {
    //         return {4.2, 3.1, 88.0};
    //     } else if (clean_name.find("Jesus Fuentes") != std::string::npos) {
    //         return {3.8, 3.0, 75.0};
    //     }
    // }
    
    // return ratings;
}

DatabaseConnection::AllSpots DatabaseConnection::find_class_spots(
    const std::vector<std::vector<std::string>>& class_codes) {
    
    AllSpots result;
    
    for (const auto& spot : class_codes) {
        std::vector<SpotOption> spot_options;
        
        for (const auto& class_code : spot) {
            SpotOption option;
            auto sections = find_sections_for_class(class_code);
            
            // Skip if no sections found
            if (sections.empty()) {
                continue;
            }
            
            // Process the sections into packages
            ClassOptions packages;
            
            // For simplicity, we'll treat each section as its own package
            // In a real implementation, you'd need to combine sections properly
            for (const auto& section_group : sections) {
                for (const auto& section : section_group) {
                    packages.push_back({section});
                }
            }
            
            option[class_code] = packages;
            spot_options.push_back(option);
        }
        
        result.push_back(spot_options);
    }
    
    return result;
}
