package com.mosa.music

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * WebView subclass that keeps active audio playback alive when the Activity moves
 * into the background or the screen locks while MediaPlaybackService is running.
 */
class BackgroundWebView(context: Context) : WebView(context) {

    @Volatile
    var keepAwakeInBackground: Boolean = false

    override fun onWindowVisibilityChanged(visibility: Int) {
        if (keepAwakeInBackground && visibility != View.VISIBLE) {
            super.onWindowVisibilityChanged(View.VISIBLE)
            return
        }
        super.onWindowVisibilityChanged(visibility)
    }
}
