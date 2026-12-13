#include "field_json.hpp"
#include <userver/server/handlers/exceptions.hpp>

namespace services {
using namespace userver;

static int ReadDimension(const formats::json::Value &value,
                         int fallback = ScrabbleGame::kDefaultSize) {
    if (value.IsMissing())
        return fallback;
    const int size = value.IsInt() ? value.As<int>() : 0;
    if (size < 1 || size > ScrabbleGame::kMaxSize)
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"Invalid field dimensions"}};
    return size;
}

ScrabbleGame::Prices ReadDefaultField(const formats::json::Value &body) {
    return ScrabbleGame::DefaultPrices(ReadDimension(body["width"]),
                                       ReadDimension(body["height"]));
}

[[noreturn]] static void InvalidPrices() {
    throw server::handlers::ClientError{
        server::handlers::ExternalBody{"Invalid prices"}};
}

ScrabbleGame::Prices ReadField(const formats::json::Value &body) {
    const auto prices = body["prices"];
    if (prices.IsMissing())
        return ReadDefaultField(body);

    // Infer omitted dimensions from the matrix. Bound them before allocating.
    if (!prices.IsArray() || prices.IsEmpty() ||
        prices.GetSize() > ScrabbleGame::kMaxSize)
        InvalidPrices();
    const auto first = prices[0];
    if (!first.IsArray() || first.IsEmpty() ||
        first.GetSize() > ScrabbleGame::kMaxSize)
        InvalidPrices();

    const int width = static_cast<int>(prices.GetSize());
    const int height = static_cast<int>(first.GetSize());
    if (ReadDimension(body["width"], width) != width ||
        ReadDimension(body["height"], height) != height)
        InvalidPrices();

    ScrabbleGame::Prices result(width, std::vector<int>(height));
    for (int x = 0; x < width; ++x) {
        const auto column = prices[x];
        if (!column.IsArray() || column.GetSize() != first.GetSize())
            InvalidPrices();
        for (int y = 0; y < height; ++y) {
            const auto cell = column[y];
            if (!cell.IsInt())
                InvalidPrices();
            const int code = cell.As<int>();
            if (code < static_cast<int>(ScrabbleGame::Bonus::None) ||
                code > static_cast<int>(ScrabbleGame::Bonus::TripleWord))
                InvalidPrices();
            result[x][y] = code;
        }
    }
    return result;
}

} // namespace services
