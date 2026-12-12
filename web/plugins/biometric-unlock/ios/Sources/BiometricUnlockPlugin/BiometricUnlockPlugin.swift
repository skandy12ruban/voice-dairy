import Capacitor
import Foundation
import LocalAuthentication

/// Face ID / Touch ID for the app lock. Biometrics only: the app's own PIN is the fallback, not the phone passcode.
@objc(BiometricUnlockPlugin)
public class BiometricUnlockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BiometricUnlockPlugin"
    public let jsName = "BiometricUnlock"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "verify", returnType: CAPPluginReturnPromise),
    ]

    /// type: "face", "touch" or "none" (no hardware, or nothing enrolled).
    @objc func available(_ call: CAPPluginCall) {
        let ctx = LAContext()
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return call.resolve(["type": "none"]) }
        call.resolve(["type": ctx.biometryType == .faceID ? "face" : ctx.biometryType == .touchID ? "touch" : "none"])
    }

    /// Resolves { ok } — false when the person cancels or it fails; the lock screen then offers the PIN.
    @objc func verify(_ call: CAPPluginCall) {
        let ctx = LAContext()
        ctx.localizedFallbackTitle = "" // hides "Enter Passcode": the fallback is the app's PIN, on the lock screen
        ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: call.getString("reason") ?? "Unlock your diary") { ok, _ in
            call.resolve(["ok": ok])
        }
    }
}
