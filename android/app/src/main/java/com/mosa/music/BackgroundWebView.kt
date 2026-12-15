package com.mosa.music

import android.content.Context
import android.view.View
import android.webkit.WebView

/**
 * WebView subclass that keeps active WebView fallback playback (e.g. local blob files)
 * alive when the Activity moves into the background.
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

    override fun dispatchWindowVisibilityChanged(visibility: Int) {
        if (keepAwakeInBackground && visibility != View.VISIBLE) {
            super.dispatchWindowVisibilityChanged(View.VISIBLE)
            return
        }
        super.dispatchWindowVisibilityChanged(visibility)
    }
}
