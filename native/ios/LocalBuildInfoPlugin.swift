import Foundation
import Capacitor

@objc(LocalBuildInfoPlugin)
public class LocalBuildInfoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LocalBuildInfoPlugin"
    public let jsName = "LocalBuildInfo"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProvisioningProfile", returnType: CAPPluginReturnPromise)
    ]

    @objc func getProvisioningProfile(_ call: CAPPluginCall) {
        guard let result = Self.readProvisioningProfileInfo() else {
            call.resolve([
                "available": false,
                "reason": "profile-not-found"
            ])
            return
        }

        call.resolve(result)
    }

    private static func readProvisioningProfileInfo() -> JSObject? {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision") else {
            return nil
        }

        do {
            let data = try Data(contentsOf: url)
            guard let plistData = extractProvisioningPlistData(from: data),
                  let plist = try PropertyListSerialization.propertyList(from: plistData, options: [], format: nil) as? [String: Any] else {
                return [
                    "available": false,
                    "reason": "profile-parse-failed"
                ]
            }

            var result: JSObject = [
                "available": true,
                "profilePath": url.lastPathComponent
            ]

            if let expirationDate = plist["ExpirationDate"] as? Date {
                result["expiresAt"] = isoString(from: expirationDate)
                result["expiresAtMs"] = Int64(expirationDate.timeIntervalSince1970 * 1000)
            }

            if let creationDate = plist["CreationDate"] as? Date {
                result["createdAt"] = isoString(from: creationDate)
                result["createdAtMs"] = Int64(creationDate.timeIntervalSince1970 * 1000)
            }

            if let uuid = plist["UUID"] as? String {
                result["uuid"] = uuid
            }

            if let name = plist["Name"] as? String {
                result["name"] = name
            }

            if let teamIdentifier = plist["TeamIdentifier"] as? [String], let firstTeam = teamIdentifier.first {
                result["teamIdentifier"] = firstTeam
            }

            if let provisionedDevices = plist["ProvisionedDevices"] as? [String] {
                result["provisionedDevicesCount"] = provisionedDevices.count
            }

            return result
        } catch {
            return [
                "available": false,
                "reason": "profile-read-failed",
                "message": error.localizedDescription
            ]
        }
    }

    private static func extractProvisioningPlistData(from data: Data) -> Data? {
        let profileText = String(data: data, encoding: .isoLatin1)
            ?? String(data: data, encoding: .utf8)

        guard let text = profileText,
              let start = text.range(of: "<?xml"),
              let end = text.range(of: "</plist>") else {
            return nil
        }

        let plistText = String(text[start.lowerBound..<end.upperBound])
        return plistText.data(using: .utf8)
    }

    private static func isoString(from date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
