package com.company.voicediary;

import android.Manifest;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.util.PermissionHelper;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before super.onCreate.
        registerPlugin(OfflineSpeech.class);
        registerPlugin(DeviceVoice.class);
        registerPlugin(BiometricUnlock.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Capacitor's chrome client keeps ONE pending permission callback for the whole web view, even for permissions
        // the app already holds. Overlapping requests (speech recognition restarting its mic while the location prompt
        // is open) then answer the wrong request and crash: "Either grant() or deny() has been already called".
        // A request for permissions already granted is answered here, without touching that shared callback.
        bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                List<String> needed = new ArrayList<>();
                for (String r : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) needed.add(Manifest.permission.RECORD_AUDIO);
                    else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) needed.add(Manifest.permission.CAMERA);
                }
                if (!needed.isEmpty() && PermissionHelper.hasPermissions(MainActivity.this, needed.toArray(new String[0]))) {
                    request.grant(request.getResources());
                } else {
                    super.onPermissionRequest(request);
                }
            }
        });
    }
}
