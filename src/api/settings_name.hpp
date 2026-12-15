#pragma once

#include <algorithm>
#include <iterator>
#include <optional>
#include <string>
#include <userver/formats/json/value.hpp>
#include <utf8.h>

namespace services::http {

// Use the same trimming and Unicode character limit for profiles and boards.
inline std::optional<std::string>
ParseSettingsName(const userver::formats::json::Value &value) {
    if (!value.IsString())
        return std::nullopt;
    const auto input = value.As<std::string>();
    if (!utf8::is_valid(input.begin(), input.end()))
        return std::nullopt;
    std::u32string chars;
    utf8::utf8to32(input.begin(), input.end(), std::back_inserter(chars));
    constexpr auto whitespace =
        U" \t\n\r\f\v\u00a0\u1680\u2000\u2001\u2002\u2003"
        U"\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
        U"\u2028\u2029\u202f\u205f\u3000\ufeff";
    const auto first = chars.find_first_not_of(whitespace);
    if (first == std::u32string::npos)
        return std::nullopt;
    const auto name =
        chars.substr(first, chars.find_last_not_of(whitespace) - first + 1);
    if (name.size() > 40 || std::ranges::any_of(name, [](char32_t c) {
            return c < 32 || (c >= 127 && c <= 159);
        }))
        return std::nullopt;

    std::string result;
    utf8::utf32to8(name.begin(), name.end(), std::back_inserter(result));
    return result;
}

} // namespace services::http
