package com.company.voicediary;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The phone's own text-to-speech, used when the app's voice server can't be reached. speak() resolves when the
 * sentence has been spoken or was stopped, and rejects when the phone has no installed voice for the language
 * (offline voices must be downloaded in Android's text-to-speech settings).
 */
@CapacitorPlugin(name = "DeviceVoice")
public class DeviceVoice extends Plugin {
    private TextToSpeech tts;
    private Boolean ready; // null until the engine has started
    private final List<Runnable> waiting = new ArrayList<>();
    private final Map<String, PluginCall> speaking = new ConcurrentHashMap<>();

    // Started on the first speak(), not at app start: it is only a fallback, which most sessions never need.
    private void startEngine() {
        tts = new TextToSpeech(getContext(), status -> {
            List<Runnable> run;
            synchronized (this) {
                ready = status == TextToSpeech.SUCCESS;
                run = new ArrayList<>(waiting);
                waiting.clear();
            }
            if (ready) tts.setOnUtteranceProgressListener(progress);
            for (Runnable r : run) r.run();
        });
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        Locale locale = Locale.forLanguageTag(call.getString("lang", "en-IN"));
        whenReady(() -> {
            if (!Boolean.TRUE.equals(ready)) { call.reject("No text-to-speech engine"); return; }
            if (tts.isLanguageAvailable(locale) < TextToSpeech.LANG_AVAILABLE) { call.reject("No voice installed for " + locale); return; }
            tts.setLanguage(locale);
            tts.setSpeechRate(call.getFloat("pace", 1f));
            if (Boolean.TRUE.equals(call.getBoolean("onlyOnPhone", false))) {
                Voice onPhone = voiceOnPhone(locale);
                if (onPhone == null || tts.setVoice(onPhone) != TextToSpeech.SUCCESS) { call.reject("No voice on this phone for " + locale); return; }
            }
            String id = UUID.randomUUID().toString();
            speaking.put(id, call);
            // QUEUE_FLUSH: a new sentence replaces the one playing, whose call then resolves through onStop.
            if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) done(id);
        });
    }

    private Voice voiceOnPhone(Locale locale) {
        Set<Voice> voices = tts.getVoices();
        if (voices == null) return null;
        for (Voice v : voices) {
            boolean installed = !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED);
            if (installed && !v.isNetworkConnectionRequired() && v.getLocale().getLanguage().equals(locale.getLanguage())) return v;
        }
        return null;
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null && Boolean.TRUE.equals(ready)) tts.stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (tts != null) tts.shutdown();
    }

    private void whenReady(Runnable r) {
        synchronized (this) {
            if (tts == null) startEngine();
            if (ready == null) { waiting.add(r); return; }
        }
        r.run();
    }

    private void done(String id) {
        PluginCall c = speaking.remove(id);
        if (c != null) c.resolve();
    }

    private final UtteranceProgressListener progress = new UtteranceProgressListener() {
        @Override public void onStart(String id) {}
        @Override public void onDone(String id) { done(id); }
        @Override public void onStop(String id, boolean interrupted) { done(id); }
        @Override @Deprecated public void onError(String id) { done(id); }
        @Override public void onError(String id, int code) { done(id); }
    };
}
