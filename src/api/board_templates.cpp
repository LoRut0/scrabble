#include "board_templates.hpp"
#include "field_json.hpp"
#include "settings_name.hpp"

#include <string>
#include <userver/formats/json/serialize.hpp>
#include <userver/server/handlers/exceptions.hpp>
#include <userver/storages/sqlite/execution_result.hpp>
#include <userver/storages/sqlite/operation_types.hpp>
#include <userver/storages/sqlite/options.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/storages/sqlite/transaction.hpp>
#include <utility>

namespace services::http {
using namespace userver;
namespace {

using storages::sqlite::OperationType;
constexpr int kMaxTemplates = 20;

struct TemplateRow {
    int64_t id;
    std::string name;
    std::string field_json;
};

[[noreturn]] void Reject(const char *reason) {
    throw server::handlers::ClientError{server::handlers::ExternalBody{reason}};
}

int64_t TemplateId(const formats::json::Value &body) {
    const auto value = body["template_id"];
    if (!value.IsInt64() || value.As<int64_t>() <= 0)
        Reject("Invalid template id");
    return value.As<int64_t>();
}

} // namespace

formats::json::Value BoardTemplates::List(std::optional<int64_t> saved_id) const {
    const auto rows =
        db_->Execute(OperationType::kReadOnly,
                     "SELECT id, name, field_json FROM board_templates "
                     "WHERE user_id = $1 ORDER BY id",
                     user_id_)
            .AsVector<TemplateRow>();
    formats::json::ValueBuilder response;
    response["templates"].Resize(0);
    if (saved_id)
        response["saved_template_id"] = *saved_id;
    for (const auto &row : rows) {
        auto board = FieldJson(ReadField(formats::json::FromString(row.field_json)));
        board["template_id"] = row.id;
        board["name"] = row.name;
        response["templates"].PushBack(std::move(board));
    }
    return response.ExtractValue();
}

int64_t BoardTemplates::Save(const formats::json::Value &body) const {
    std::optional<int64_t> id;
    if (!body["template_id"].IsMissing())
        id = TemplateId(body);
    const bool has_name = !body["name"].IsMissing();
    const bool has_field = !body["width"].IsMissing() ||
                           !body["height"].IsMissing() ||
                           !body["prices"].IsMissing();
    if (id && !has_name && !has_field)
        Reject("Empty template update");

    const auto name = ParseSettingsName(body["name"]);
    if ((!id || has_name) && !name)
        Reject("Invalid template name");
    std::string field;
    if (!id || has_field) {
        if (body["width"].IsMissing() || body["height"].IsMissing())
            Reject("Invalid field dimensions");
        if (body["prices"].IsMissing())
            Reject("Invalid prices");
        // Serialize only the validated layout, never the token or game rules.
        field = formats::json::ToStableString(FieldJson(ReadField(body)).ExtractValue());
    }
    auto tx = db_->Begin(OperationType::kReadWrite,
                         storages::sqlite::settings::TransactionOptions());
    if (id) {
        // A rename must preserve a layout saved in another tab, and vice versa.
        const auto update = [&] {
            if (!has_name)
                return tx.Execute("UPDATE board_templates SET field_json = $1 "
                                  "WHERE user_id = $2 AND id = $3",
                                  field, user_id_, *id)
                    .AsExecutionResult();
            if (!has_field)
                return tx.Execute("UPDATE OR IGNORE board_templates SET name = $1 "
                                  "WHERE user_id = $2 AND id = $3",
                                  *name, user_id_, *id)
                    .AsExecutionResult();
            return tx.Execute("UPDATE OR IGNORE board_templates SET name = $1, "
                              "field_json = $2 WHERE user_id = $3 AND id = $4",
                              *name, field, user_id_, *id)
                .AsExecutionResult();
        };
        if (!update().rows_affected) {
            const auto owned =
                tx.Execute("SELECT EXISTS(SELECT 1 FROM board_templates "
                           "WHERE user_id = $1 AND id = $2)",
                           user_id_, *id)
                    .AsSingleField<int>();
            Reject(owned ? "Template name already exists" : "Template not found");
        }
        tx.Commit();
        return *id;
    }

    // One statement enforces the limit even when two tabs save concurrently.
    const auto result =
        tx.Execute(R"(
            INSERT INTO board_templates (user_id, name, field_json)
            SELECT $1, $2, $3
            WHERE (SELECT COUNT(*) FROM board_templates WHERE user_id = $1) < $4
            ON CONFLICT(user_id, name) DO NOTHING
        )",
                   user_id_, *name, field, kMaxTemplates)
            .AsExecutionResult();
    if (!result.rows_affected) {
        const auto duplicate =
            tx.Execute("SELECT EXISTS(SELECT 1 FROM board_templates "
                       "WHERE user_id = $1 AND name = $2)",
                       user_id_, *name)
                .AsSingleField<int>();
        Reject(duplicate ? "Template name already exists" : "Template limit reached");
    }
    tx.Commit();
    return result.last_insert_id;
}

void BoardTemplates::Delete(const formats::json::Value &body) const {
    const auto id = TemplateId(body);
    const auto result =
        db_->Execute(OperationType::kReadWrite,
                     "DELETE FROM board_templates WHERE user_id = $1 AND id = $2",
                     user_id_, id)
            .AsExecutionResult();
    if (!result.rows_affected)
        Reject("Template not found");
}

} // namespace services::http
