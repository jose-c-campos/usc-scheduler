#pragma once
#include <vector>
#include <string>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include "section.h"

// Forward declaration for PGconn from libpq
typedef struct pg_conn PGconn;

class DatabaseConnection {
public:
    DatabaseConnection(std::string db_name, std::string user, std::string password, 
                       std::string host, int port, std::string semester = "");
    ~DatabaseConnection();
    
    // Disable copy to prevent issues with connection ownership
    DatabaseConnection(const DatabaseConnection&) = delete;
    DatabaseConnection& operator=(const DatabaseConnection&) = delete;
    
    // Core database functionality
    // Every section of one course this semester, in the database's order.
    std::vector<Section> query_sections_from_db(const std::string& class_code);
    // The same sections, grouped by exact type (alphabetically).
    std::vector<std::vector<Section>> find_sections_for_class(const std::string& class_code);

    // One professor's ratings, as stored. A part the database doesn't have is std::nullopt;
    // until the sprint's Phase 1C it read as 0, so a missing would-take-again counted as 0%.
    // RMP's qualities and difficulties run 1-5, so a stored 0 means none as well;
    // would-take-again is a percentage where 0 is a real answer.
    struct ProfessorRating {
        std::optional<double> quality;
        std::optional<double> difficulty;
        std::optional<double> would_take_again;
        std::optional<double> course_specific_quality;
        std::optional<double> course_specific_difficulty;
    };
    
    ProfessorRating get_professor_ratings(const std::string& professor_name, 
                                         const std::string& class_code);
    
    // Schedule building
    using ClassPackage = std::vector<Section>;
    using ClassOptions = std::vector<ClassPackage>;
    using SpotOption = std::map<std::string, ClassOptions>;
    using AllSpots = std::vector<std::vector<SpotOption>>;
    
    AllSpots find_class_spots(const std::vector<std::vector<std::string>>& class_codes);

    // Getters for database connection parameters
    std::string get_db_name() const { return db_name_; }
    std::string get_user() const { return user_; }
    std::string get_password() const { return password_; }
    std::string get_host() const { return host_; }
    int get_port() const { return port_; }
    std::string get_semester() const { return semester_; }

private:
    PGconn* conn;
    std::string semester_;
    
    // Database connection parameters
    std::string db_name_;
    std::string user_;
    std::string password_;
    std::string host_;
    int port_;
    
    // Helper methods
    bool execute_query(const std::string& query, const std::vector<std::string>& params = {});
    
    // Error handling
    void check_connection() const;
    std::string get_last_error() const;
};