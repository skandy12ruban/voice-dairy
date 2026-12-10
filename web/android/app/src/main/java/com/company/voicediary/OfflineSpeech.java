package com.company.voicediary;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

/**
 * Android speech recognition for the live transcript taken while recording, which is also the transcript used when
 * the speech server can't be reached. Uses the on-device recognizer when the phone has one (nothing leaves the phone),
 * otherwise the regular recognizer asked to prefer offline. The web view has no Web Speech API, hence this plugin.
 * Android's recognizer stops after each pause, so it is restarted until stop() to cover a whole memory.
 * Events: "result" {text, final}, "end" once stopped.
 */
@CapacitorPlugin(name = "OfflineSpeech")
public class OfflineSpeech extends Plugin {
    private static final int MAX_ERRORS_IN_A_ROW = 5; // a broken recognizer must not restart forever

    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer sr;
    private Intent intent;
    private boolean active;
    private boolean onDevice;
    private int errorsInARow;

    @PluginMethod
    public void start(PluginCall call) {
        String lang = call.getString("lang", "en-IN");
        main.post(() -> {
            destroy();
            Context ctx = getContext();
            onDevice = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx);
            if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(ctx)) {
                call.reject("Speech recognition is not available on this device");
                return;
            }
            intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
            active = true;
            errorsInARow = 0;
            create();
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        main.post(() -> {
            active = false;
            // Ends with a last onResults/onError, which sends "end"; the web side also times out in case it never comes.
            if (sr != null) sr.stopListening();
            else notifyListeners("end", new JSObject());
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        active = false;
        main.post(this::destroy);
    }

    private void create() {
        Context ctx = getContext();
        sr = onDevice ? SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx) : SpeechRecognizer.createSpeechRecognizer(ctx);
        sr.setRecognitionListener(listener);
        sr.startListening(intent);
    }

    private void destroy() {
        if (sr != null) {
            sr.destroy();
            sr = null;
        }
    }

    private void finish() {
        destroy();
        notifyListeners("end", new JSObject());
    }

    private void emit(Bundle b, boolean isFinal) {
        ArrayList<String> m = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (m == null || m.isEmpty() || m.get(0).trim().isEmpty()) return;
        JSObject r = new JSObject();
        r.put("text", m.get(0));
        r.put("final", isFinal);
        notifyListeners("result", r);
    }

    private final RecognitionListener listener = new RecognitionListener() {
        @Override public void onResults(Bundle b) {
            errorsInARow = 0;
            emit(b, true);
            if (active) sr.startListening(intent); else finish();
        }

        @Override public void onPartialResults(Bundle b) { emit(b, false); }

        @Override public void onError(int error) {
            Log.d("OfflineSpeech", "error " + error + (onDevice ? " (on-device)" : ""));
            if (!active) { finish(); return; }
            // The on-device recognizer has no pack for this language: ask Android to fetch it for next time (it
            // downloads in the background when online), and use the regular recognizer for now.
            if (onDevice && (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)) {
                if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE && Build.VERSION.SDK_INT >= 33 && sr != null) {
                    try { sr.triggerModelDownload(intent); } catch (RuntimeException ignored) { /* not offered by this recognizer */ }
                }
                onDevice = false;
                destroy();
                create();
                return;
            }
            // Silence (no match / timeout) is normal between sentences; anything else counts towards giving up.
            boolean silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
            if (!silence && ++errorsInARow > MAX_ERRORS_IN_A_ROW) { active = false; finish(); return; }
            main.postDelayed(() -> {
                if (!active) return;
                if (silence && sr != null) { sr.startListening(intent); return; } // same as after a result: no rebuild
                destroy();
                create();
            }, error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ? 300 : 0);
        }

        @Override public void onReadyForSpeech(Bundle b) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float v) {}
        @Override public void onBufferReceived(byte[] b) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int t, Bundle b) {}
    };
}
