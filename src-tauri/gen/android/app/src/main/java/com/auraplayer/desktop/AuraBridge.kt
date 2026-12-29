package com.auraplayer.desktop

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.media3.common.util.UnstableApi

@UnstableApi
class AuraBridge(
    private val activity: MainActivity,
    private val webView: WebView
) {
    private val systemVisualizer = SystemVisualizer(activity) { json ->
        emitEvent("aura-android-spectrum", json)
    }

    init {
        AuraPlaybackService.stateCallback = { json -> emitEvent("aura-android-state", json) }
        AuraPlaybackService.spectrumCallback = { json -> emitEvent("aura-android-spectrum", json) }
        AuraPlaybackService.endedCallback = { emitEvent("aura-android-ended", "{}") }
        AuraCompanionListenerService.companionCallback = { json -> emitEvent("aura-android-companion", json) }
        AuraPlaybackService.webMediaActionCallback = { action, posMs ->
            val safe = action.replace("'", "")
            emitEvent("aura-android-media-action", "{\"action\":\"$safe\",\"positionMs\":$posMs}")
        }
    }

    fun releaseResources() {
        systemVisualizer.release()
    }

    @JavascriptInterface
    fun hasVisualizerPermission(): Boolean = systemVisualizer.hasPermission()

    @JavascriptInterface
    fun requestVisualizerPermission() {
        activity.runOnUiThread {
            ActivityCompat.requestPermissions(
                activity,
                arrayOf(Manifest.permission.RECORD_AUDIO),
                4703
            )
        }
    }

    @JavascriptInterface
    fun setSystemVisualizerActive(enabled: Boolean) {
        systemVisualizer.setActive(enabled)
    }

    fun notifyVisualizerPermissionResult(granted: Boolean) {
        emitEvent("aura-android-visualizer-perm", "{\"granted\":$granted}")
    }

    @JavascriptInterface
    fun syncWebMedia(
        title: String,
        artist: String,
        artworkUrl: String,
        isPlaying: Boolean,
        positionMs: Long,
        durationMs: Long
    ) {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_SYNC_WEB_MEDIA
            putExtra(AuraPlaybackService.EXTRA_WEB_TITLE, title)
            putExtra(AuraPlaybackService.EXTRA_WEB_ARTIST, artist)
            putExtra(AuraPlaybackService.EXTRA_WEB_ARTWORK, artworkUrl)
            putExtra(AuraPlaybackService.EXTRA_WEB_PLAYING, isPlaying)
            putExtra(AuraPlaybackService.EXTRA_WEB_POS, positionMs)
            putExtra(AuraPlaybackService.EXTRA_WEB_DUR, durationMs)
        }
        AuraPlaybackService.sendCommand(activity, intent)
    }

    @JavascriptInterface
    fun stopWebMedia() {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_STOP_WEB_MEDIA
        }
        try {
            activity.startService(intent)
        } catch (_: Exception) {
        }
    }

    @JavascriptInterface
    fun logInfo(msg: String) {
        Log.i("AuraYT", msg.take(300))
    }

    private fun emitEvent(name: String, jsonDetail: String) {
        val js = "window.dispatchEvent(new CustomEvent('$name',{detail:$jsonDetail}));"
        webView.post { webView.evaluateJavascript(js, null) }
    }

    @JavascriptInterface
    fun isAndroid(): Boolean = true

    @JavascriptInterface
    fun playTrack(trackJson: String) {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_PLAY_JSON
            putExtra(AuraPlaybackService.EXTRA_TRACK_JSON, trackJson)
        }
        AuraPlaybackService.sendCommand(activity, intent)
    }

    @JavascriptInterface
    fun togglePlay() {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_TOGGLE
        }
        AuraPlaybackService.sendCommand(activity, intent)
    }

    @JavascriptInterface
    fun seek(ms: Long) {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_SEEK
            putExtra(AuraPlaybackService.EXTRA_SEEK_MS, ms)
        }
        AuraPlaybackService.sendCommand(activity, intent)
    }

    @JavascriptInterface
    fun setVolume(vol: Float) {
        val intent = Intent(activity, AuraPlaybackService::class.java).apply {
            action = AuraPlaybackService.ACTION_VOLUME
            putExtra(AuraPlaybackService.EXTRA_VOLUME, vol)
        }
        AuraPlaybackService.sendCommand(activity, intent)
    }

    @JavascriptInterface
    fun scanLocalAudio(): String {
        return if (hasAudioPermission()) LocalMediaScanner.scan(activity) else "[]"
    }

    @JavascriptInterface
    fun hasAudioPermission(): Boolean {
        val perm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Manifest.permission.READ_MEDIA_AUDIO
        } else {
            Manifest.permission.READ_EXTERNAL_STORAGE
        }
        return ContextCompat.checkSelfPermission(activity, perm) == PackageManager.PERMISSION_GRANTED
    }

    @JavascriptInterface
    fun requestAudioPermission() {
        val perms = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            arrayOf(Manifest.permission.READ_MEDIA_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
        } else {
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        activity.runOnUiThread {
            ActivityCompat.requestPermissions(activity, perms, 4701)
        }
    }

    @JavascriptInterface
    fun hasCompanionPermission(): Boolean = AuraCompanionListenerService.isPermissionGranted(activity)

    @JavascriptInterface
    fun openCompanionSettings() {
        activity.runOnUiThread {
            val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
            activity.startActivity(intent)
        }
    }

    @JavascriptInterface
    fun setCompanionMode(enabled: Boolean) {
        if (enabled) {
            val intent = Intent(activity, AuraPlaybackService::class.java).apply {
                action = AuraPlaybackService.ACTION_STOP
            }
            activity.startService(intent)
        }
    }

    @JavascriptInterface
    fun companionControl(action: String, seekMs: Long) {
        AuraCompanionListenerService.control(action, seekMs)
    }

    @JavascriptInterface
    fun getAudioSessionId(): Int = AuraPlaybackService.currentAudioSessionId

    @JavascriptInterface
    fun getPlaybackState(): String = AuraPlaybackService.lastStateJson

    @JavascriptInterface
    fun getCompanionState(): String = AuraCompanionListenerService.lastCompanionJson

    @JavascriptInterface
    fun openExternalUrl(url: String) {
        val trimmed = url.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() || it.isISOControl() }) return
        val allowed = listOf(
            "https://www.youtube.com/",
            "https://music.youtube.com/",
            "https://github.com/saolos12/AuraPlayer",
            "https://console.cloud.google.com/",
            "https://accounts.google.com/"
        )
        if (allowed.none { trimmed.startsWith(it) }) return
        activity.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(trimmed)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
            } catch (_: Exception) {
                // No browser handler available
            }
        }
    }
}
