package com.auraplayer.desktop

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * Companion Mode on Android using NotificationListenerService + MediaSessionManager.
 * Detects Spotify, YouTube Music, Tidal, SpatialFlow, or browsers without modifying them.
 */
class AuraCompanionListenerService : NotificationListenerService() {

    companion object {
        @Volatile var instance: AuraCompanionListenerService? = null
        @Volatile var lastCompanionJson: String =
            """{"available":false,"appId":"","title":"","artist":"","album":"","isPlaying":false,"positionMs":0,"durationMs":0,"artworkUrl":null}"""
        @Volatile var companionCallback: ((String) -> Unit)? = null

        fun isPermissionGranted(ctx: Context): Boolean {
            val enabled = Settings.Secure.getString(
                ctx.contentResolver,
                "enabled_notification_listeners"
            ) ?: return false
            return enabled.contains(ctx.packageName)
        }

        fun control(action: String, seekMs: Long) {
            val ctrl = instance?.activeController() ?: return
            val tc = ctrl.transportControls
            when (action) {
                "play" -> tc.play()
                "pause" -> tc.pause()
                "toggle" -> {
                    val st = ctrl.playbackState?.state
                    if (st == PlaybackState.STATE_PLAYING) tc.pause() else tc.play()
                }
                "next" -> tc.skipToNext()
                "prev" -> tc.skipToPrevious()
                "seek" -> tc.seekTo(seekMs.coerceAtLeast(0L))
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var lastTrackKey = ""
    private var cachedArtB64: String? = null

    private val poller = object : Runnable {
        override fun run() {
            pollActiveSession()
            handler.postDelayed(this, 750L)
        }
    }

    override fun onListenerConnected() {
        super.onListenerConnected()
        instance = this
        handler.post(poller)
    }

    override fun onListenerDisconnected() {
        handler.removeCallbacks(poller)
        instance = null
        super.onListenerDisconnected()
    }

    private fun activeController(): MediaController? {
        return try {
            val msm = getSystemService(Context.MEDIA_SESSION_SERVICE) as MediaSessionManager
            val cn = ComponentName(this, AuraCompanionListenerService::class.java)
            val list = msm.getActiveSessions(cn).filter { it.packageName != packageName }
            list.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PLAYING }
                ?: list.firstOrNull()
        } catch (_: SecurityException) {
            null
        }
    }

    private fun pollActiveSession() {
        val ctrl = activeController()
        if (ctrl == null) {
            lastTrackKey = ""
            cachedArtB64 = null
            val empty = """{"available":false,"appId":"","title":"","artist":"","album":"","isPlaying":false,"positionMs":0,"durationMs":0,"artworkUrl":null}"""
            lastCompanionJson = empty
            companionCallback?.invoke(empty)
            return
        }

        val md = ctrl.metadata
        val title = md?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: ""
        val artist = md?.getString(MediaMetadata.METADATA_KEY_ARTIST) ?: ""
        val album = md?.getString(MediaMetadata.METADATA_KEY_ALBUM) ?: ""
        val dur = md?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.coerceAtLeast(0L) ?: 0L
        val pb = ctrl.playbackState
        val isPlaying = pb?.state == PlaybackState.STATE_PLAYING
        val pos = pb?.position?.coerceAtLeast(0L) ?: 0L

        val key = "${ctrl.packageName}|$artist|$title"
        if (key != lastTrackKey) {
            lastTrackKey = key
            val bmp: Bitmap? = md?.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART)
                ?: md?.getBitmap(MediaMetadata.METADATA_KEY_ART)
            cachedArtB64 = bmp?.let { encodeBitmap(it) }
        }

        val obj = JSONObject()
            .put("available", title.isNotBlank())
            .put("appId", ctrl.packageName)
            .put("title", title)
            .put("artist", artist)
            .put("album", album)
            .put("isPlaying", isPlaying)
            .put("positionMs", pos)
            .put("durationMs", dur)
            .put("artworkUrl", cachedArtB64 ?: JSONObject.NULL)
        val json = obj.toString()
        lastCompanionJson = json
        companionCallback?.invoke(json)
    }

    private fun encodeBitmap(bmp: Bitmap): String? {
        return try {
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            "data:image/jpeg;base64,$b64"
        } catch (_: Exception) {
            null
        }
    }
}
