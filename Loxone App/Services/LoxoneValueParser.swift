//
//  LoxoneValueParser.swift
//  Loxone App
//
//  Dedicated parser for Loxone state values, extracted from LoxoneService
//  for independent testability and separation of concerns
//

import Foundation

struct LoxoneValueParser {

    /// Extract a numeric value from a formatted Loxone state string.
    /// Handles European decimal format (comma), percentage signs, degree symbols, units, etc.
    /// Examples: "38%" → 38.0, "23.1°" → 23.1, "22,5°C" → 22.5, "0W/m²" → 0.0, "4km/h" → 4.0, "1019hPa" → 1019.0
    static func extractDouble(from string: String) -> Double? {
        let allowedCharacters = CharacterSet(charactersIn: "0123456789.,-")
        let numericString = string.unicodeScalars
            .filter { allowedCharacters.contains($0) }
            .map { String($0) }
            .joined()
        let normalizedString = numericString.replacingOccurrences(of: ",", with: ".")
        return Double(normalizedString)
    }

    /// Parse a state update response value, trying numeric first, then string extraction.
    /// Returns nil if the value cannot be parsed.
    static func parseStateValue(_ rawValue: Any) -> Double? {
        if let doubleValue = rawValue as? Double {
            return doubleValue
        }
        if let intValue = rawValue as? Int {
            return Double(intValue)
        }
        if let stringValue = rawValue as? String, !stringValue.isEmpty {
            return extractDouble(from: stringValue)
        }
        return nil
    }
}
