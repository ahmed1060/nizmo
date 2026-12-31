package com.shsd.nizmo;

import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * What's behind the page (lib/phone-screen.ts; README, The whole screen).
 *
 * An Android web view before version 140 can't say how much of the page the
 * phone's own bars cover, so Capacitor keeps the page between them instead.
 * The two strips left take the window's colour, which follows the phone's
 * theme and not Nizmo's: this gives them the page's.
 */
@CapacitorPlugin(name = "NizmoScreen")
public class NizmoScreenPlugin extends Plugin {

    private Integer ground;

    @PluginMethod
    public void setGround(PluginCall call) {
        try {
            ground = Color.parseColor(call.getString("colour", ""));
        } catch (IllegalArgumentException e) {
            call.reject("Not a colour.", "INVALID_COLOUR", e);
            return;
        }
        paint();
        call.resolve();
    }

    /** Turning the phone, or its own theme changing, has Capacitor put the window's colour back. */
    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        paint();
    }

    /** After whatever is under way now, so it's this colour that stays. */
    private void paint() {
        if (ground == null) return;
        View window = getActivity().getWindow().getDecorView();
        window.post(() -> window.setBackgroundColor(ground));
    }
}
