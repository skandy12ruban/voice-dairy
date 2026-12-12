package com.company.voicediary;

import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK;

import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Fingerprint / face unlock for the app lock (same JS API as the iOS plugin in web/plugins/biometric-unlock).
 * Biometrics only: the app's own PIN is the fallback, so the prompt's button says so instead of offering the phone's PIN.
 */
@CapacitorPlugin(name = "BiometricUnlock")
public class BiometricUnlock extends Plugin {

    @PluginMethod
    public void available(PluginCall call) {
        boolean ok = BiometricManager.from(getContext()).canAuthenticate(BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS;
        JSObject out = new JSObject();
        out.put("type", ok ? "biometric" : "none");
        call.resolve(out);
    }

    @PluginMethod
    public void verify(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) getActivity(), ContextCompat.getMainExecutor(getContext()),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) { done(call, true); }

                    @Override
                    public void onAuthenticationError(int code, CharSequence message) { done(call, false); }
                    // onAuthenticationFailed (one unrecognised finger) keeps the prompt open: nothing to resolve yet.
                });
            prompt.authenticate(new BiometricPrompt.PromptInfo.Builder()
                .setTitle(call.getString("reason", "Unlock your diary"))
                .setNegativeButtonText(call.getString("cancel", "Use PIN"))
                .setAllowedAuthenticators(BIOMETRIC_WEAK)
                .build());
        });
    }

    private static void done(PluginCall call, boolean ok) {
        JSObject out = new JSObject();
        out.put("ok", ok);
        call.resolve(out);
    }
}
