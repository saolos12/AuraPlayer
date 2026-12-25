package com.auraplayer.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata as PlatformMediaMetadata
import android.media.audiofx.AudioEffect
import android.media.session.MediaSession as PlatformMediaSession
import android.media.session.PlaybackState as PlatformPlaybackState
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.session.MediaSession
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Foreground Hi-Res playback service backed by Media3 ExoPlayer AND also hosts a native
 * MediaSession + WakeLock + MediaStyle notification for WebView/YouTube background playback.
 */
@UnstableApi
class AuraPlaybackService : Service() {

    companion object {
        const val CHANNEL_ID = "auraplayer_playback"
        const val NOTIF_ID = 4791
        const val ACTION_PLAY_JSON = "com.auraplayer.PLAY_JSON"
        const val ACTION_TOGGLE = "com.auraplayer.TOGGLE"
        const val ACTION_SEEK = "com.auraplayer.SEEK"
        const val ACTION_VOLUME = "com.auraplayer.VOLUME"
        const val ACTION_STOP = "com.auraplayer.STOP"

        const val ACTION_SYNC_WEB_MEDIA = "com.auraplayer.SYNC_WEB_MEDIA"
        const val ACTION_STOP_WEB_MEDIA = "com.auraplayer.STOP_WEB_MEDIA"
        const val ACTION_WEB_TOGGLE = "com.auraplayer.WEB_TOGGLE"
        const val ACTION_WEB_NEXT = "com.auraplayer.WEB_NEXT"
        const val ACTION_WEB_PREV = "com.auraplayer.WEB_PREV"

        const val EXTRA_TRACK_JSON = "track_json"
        const val EXTRA_SEEK_MS = "seek_ms"
        const val EXTRA_VOLUME = "volume"
        const val EXTRA_WEB_TITLE = "web_title"
        const val EXTRA_WEB_ARTIST = "web_artist"
        const val EXTRA_WEB_ARTWORK = "web_artwork"
        const val EXTRA_WEB_PLAYING = "web_playing"
        const val EXTRA_WEB_POS = "web_pos"
        const val EXTRA_WEB_DUR = "web_dur"

        @Volatile var currentAudioSessionId: Int = 0
        @Volatile var lastStateJson: String = "{}"
        @Volatile var stateCallback: ((String) -> Unit)? = null
        @Volatile var spectrumCallback: ((String) -> Unit)? = null
        @Volatile var endedCallback: (() -> Unit)? = null

        @Volatile var webMediaActive: Boolean = false
        @Volatile var webMediaPlaying: Boolean = false
        @Volatile var lastWebPlayingAtMs: Long = 0L
        @Volatile var webMediaActionCallback: ((String, Long) -> Unit)? = null

        fun shouldKeepWebViewAlive(): Boolean {
            return webMediaActive || webMediaPlaying || (System.currentTimeMillis() - lastWebPlayingAtMs < 5000L)
        }

        fun sendCommand(ctx: Context, intent: Intent) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(intent)
                } else {
                    ctx.startService(intent)
                }
            } catch (_: Exception) {
                try {
                    ctx.startService(intent)
                } catch (_: Exception) {
                }
            }
        }
    }

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private var webMediaSession: PlatformMediaSession? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val artExecutor = Executors.newSingleThreadExecutor()
    private var lastArtUrl: String = ""
    private var lastArtBitmap: Bitmap? = null
    private var webTitle: String = "AuraPlayer"
    private var webArtist: String = ""
    private var webPosMs: Long = 0L
    private var webDurMs: Long = 0L

    private var announcedSessionId: Int = 0
    private var currentTrackObj: JSONObject? = null
    private var lastError: String? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    private val ticker = object : Runnable {
        override fun run() {
            emitState()
            if (player?.isPlaying == true) {
                mainHandler.postDelayed(this, 60L)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        val fftProcessor = FftAudioProcessor { bands, bass, mid, treble, energy ->
            val cb = spectrumCallback ?: return@FftAudioProcessor
            val arr = JSONArray()
            for (b in bands) arr.put(b.toDouble())
            val obj = JSONObject()
                .put("bands", arr)
                .put("bass", bass.toDouble())
                .put("mid", mid.toDouble())
                .put("treble", treble.toDouble())
                .put("energy", energy.toDouble())
            cb(obj.toString())
        }

        val renderersFactory = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                    .setAudioProcessors(arrayOf(fftProcessor))
                    .build()
            }
        }

        val attrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exo = ExoPlayer.Builder(this, renderersFactory)
            .setAudioAttributes(attrs, true)
            .setHandleAudioBecomingNoisy(true)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                updateAudioEffectSession(audioSessionId)
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying) {
                    webMediaActive = false
                    webMediaPlaying = false
                    lastWebPlayingAtMs = 0L
                    releaseWakeLock()
                    mainHandler.removeCallbacks(ticker)
                    mainHandler.post(ticker)
                }
                emitState()
                if (!webMediaActive) updateNotification()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    endedCallback?.invoke()
                }
                emitState()
                if (!webMediaActive) updateNotification()
            }

            override fun onPlayerError(error: PlaybackException) {
                lastError = error.localizedMessage ?: "Error de reproducción ExoPlayer"
                emitState()
            }
        })

        player = exo
        mediaSession = MediaSession.Builder(this, exo).build()
        updateAudioEffectSession(exo.audioSessionId)
        initWebMediaSession()
        startServiceForeground(buildNotification("AuraPlayer", "Listo para escuchar", false))
    }

    private fun initWebMediaSession() {
        val ms = PlatformMediaSession(this, "AuraPlayerWeb")
        ms.setCallback(object : PlatformMediaSession.Callback() {
            override fun onPlay() {
                webMediaActionCallback?.invoke("play", 0L)
            }
            override fun onPause() {
                webMediaActionCallback?.invoke("pause", 0L)
            }
            override fun onStop() {
                webMediaActionCallback?.invoke("pause", 0L)
            }
            override fun onSkipToNext() {
                webMediaActionCallback?.invoke("next", 0L)
            }
            override fun onSkipToPrevious() {
                webMediaActionCallback?.invoke("prev", 0L)
            }
            override fun onSeekTo(pos: Long) {
                webMediaActionCallback?.invoke("seek", pos.coerceAtLeast(0L))
            }
        })
        webMediaSession = ms
    }

    private fun startServiceForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIF_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } else {
            startForeground(NOTIF_ID, notification)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        val wl = wakeLock ?: pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AuraPlayer:WebMedia").also {
            it.setReferenceCounted(false)
            wakeLock = it
        }
        wl.acquire(4L * 60L * 60L * 1000L) // 4h max safety timeout
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_JSON -> {
                webMediaActive = false
                webMediaPlaying = false
                lastWebPlayingAtMs = 0L
                webMediaSession?.isActive = false
                releaseWakeLock()
                val raw = intent.getStringExtra(EXTRA_TRACK_JSON)
                if (!raw.isNullOrBlank()) {
                    playFromJson(raw)
                }
            }
            ACTION_TOGGLE -> {
                val p = player ?: return START_STICKY
                if (p.isPlaying) p.pause() else p.play()
            }
            ACTION_SEEK -> {
                val ms = intent.getLongExtra(EXTRA_SEEK_MS, 0L)
                player?.seekTo(ms.coerceAtLeast(0L))
                emitState()
            }
            ACTION_VOLUME -> {
                val v = intent.getFloatExtra(EXTRA_VOLUME, 0.85f).coerceIn(0f, 1f)
                player?.volume = v
                emitState()
            }
            ACTION_STOP -> {
                webMediaActive = false
                webMediaPlaying = false
                lastWebPlayingAtMs = 0L
                webMediaSession?.isActive = false
                releaseWakeLock()
                player?.stop()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            ACTION_SYNC_WEB_MEDIA -> {
                val title = intent.getStringExtra(EXTRA_WEB_TITLE).orEmpty().ifBlank { "AuraPlayer" }
                val artist = intent.getStringExtra(EXTRA_WEB_ARTIST).orEmpty()
                val artwork = intent.getStringExtra(EXTRA_WEB_ARTWORK).orEmpty()
                val playing = intent.getBooleanExtra(EXTRA_WEB_PLAYING, false)
                val posMs = intent.getLongExtra(EXTRA_WEB_POS, 0L).coerceAtLeast(0L)
                val durMs = intent.getLongExtra(EXTRA_WEB_DUR, 0L).coerceAtLeast(0L)
                syncWebMediaNotification(title, artist, artwork, playing, posMs, durMs)
            }
            ACTION_STOP_WEB_MEDIA -> {
                webMediaActive = false
                webMediaPlaying = false
                lastWebPlayingAtMs = 0L
                webMediaSession?.isActive = false
                releaseWakeLock()
                if (player?.isPlaying != true) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            }
            ACTION_WEB_TOGGLE -> webMediaActionCallback?.invoke("toggle", 0L)
            ACTION_WEB_NEXT -> webMediaActionCallback?.invoke("next", 0L)
            ACTION_WEB_PREV -> webMediaActionCallback?.invoke("prev", 0L)
        }
        return START_STICKY
    }

    private fun syncWebMediaNotification(
        title: String,
        artist: String,
        artworkUrl: String,
        playing: Boolean,
        posMs: Long,
        durMs: Long
    ) {
        if (player?.isPlaying == true) {
            player?.pause()
        }
        webMediaActive = true
        webMediaPlaying = playing
        if (playing) {
            lastWebPlayingAtMs = System.currentTimeMillis()
        }
        webTitle = title
        webArtist = artist
        webPosMs = posMs
        webDurMs = durMs

        if (playing) acquireWakeLock() else releaseWakeLock()

        updateWebMediaSessionState()
        val notif = buildWebMediaNotification(title, artist, playing, lastArtBitmap.takeIf { artworkUrl == lastArtUrl })
        startServiceForeground(notif)

        if (artworkUrl.isNotBlank() && artworkUrl != lastArtUrl && artworkUrl.startsWith("http")) {
            val targetUrl = artworkUrl
            lastArtUrl = targetUrl
            lastArtBitmap = null
            artExecutor.execute {
                val bmp = fetchScaledBitmap(targetUrl)
                if (bmp != null && lastArtUrl == targetUrl && webMediaActive) {
                    lastArtBitmap = bmp
                    mainHandler.post {
                        if (webMediaActive && lastArtUrl == targetUrl) {
                            updateWebMediaSessionState()
                            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                            nm.notify(NOTIF_ID, buildWebMediaNotification(webTitle, webArtist, webMediaPlaying, bmp))
                        }
                    }
                }
            }
        }
    }

    private fun updateWebMediaSessionState() {
        val ms = webMediaSession ?: return
        ms.isActive = webMediaActive
        val mdBuilder = PlatformMediaMetadata.Builder()
            .putString(PlatformMediaMetadata.METADATA_KEY_TITLE, webTitle)
            .putString(PlatformMediaMetadata.METADATA_KEY_ARTIST, webArtist)
            .putLong(PlatformMediaMetadata.METADATA_KEY_DURATION, webDurMs)
        val bmp = lastArtBitmap
        if (bmp != null) {
            mdBuilder.putBitmap(PlatformMediaMetadata.METADATA_KEY_ALBUM_ART, bmp)
        }
        ms.setMetadata(mdBuilder.build())

        val actions = PlatformPlaybackState.ACTION_PLAY or
            PlatformPlaybackState.ACTION_PAUSE or
            PlatformPlaybackState.ACTION_PLAY_PAUSE or
            PlatformPlaybackState.ACTION_SKIP_TO_NEXT or
            PlatformPlaybackState.ACTION_SKIP_TO_PREVIOUS or
            PlatformPlaybackState.ACTION_SEEK_TO or
            PlatformPlaybackState.ACTION_STOP
        val stateCode = if (webMediaPlaying) PlatformPlaybackState.STATE_PLAYING else PlatformPlaybackState.STATE_PAUSED
        val pbState = PlatformPlaybackState.Builder()
            .setActions(actions)
            .setState(stateCode, webPosMs, if (webMediaPlaying) 1f else 0f)
            .build()
        ms.setPlaybackState(pbState)
    }

    private fun fetchScaledBitmap(urlStr: String): Bitmap? {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("User-Agent", "AuraPlayer/0.2")
            }
            conn.inputStream.use { stream ->
                val raw = BitmapFactory.decodeStream(stream) ?: return null
                val maxDim = 256
                if (raw.width <= maxDim && raw.height <= maxDim) return raw
                val scale = maxDim.toFloat() / maxOf(raw.width, raw.height).toFloat()
                Bitmap.createScaledBitmap(
                    raw,
                    (raw.width * scale).toInt().coerceAtLeast(1),
                    (raw.height * scale).toInt().coerceAtLeast(1),
                    true
                )
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun buildWebMediaNotification(
        title: String,
        artist: String,
        playing: Boolean,
        largeIcon: Bitmap?
    ): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val prevIntent = PendingIntent.getService(
            this,
            10,
            Intent(this, AuraPlaybackService::class.java).setAction(ACTION_WEB_PREV),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val toggleIntent = PendingIntent.getService(
            this,
            11,
            Intent(this, AuraPlaybackService::class.java).setAction(ACTION_WEB_TOGGLE),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val nextIntent = PendingIntent.getService(
            this,
            12,
            Intent(this, AuraPlaybackService::class.java).setAction(ACTION_WEB_NEXT),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        builder
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(openIntent)
            .setOngoing(playing)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_previous, "Anterior", prevIntent).build())
            .addAction(
                Notification.Action.Builder(
                    if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                    if (playing) "Pausar" else "Reproducir",
                    toggleIntent
                ).build()
            )
            .addAction(Notification.Action.Builder(android.R.drawable.ic_media_next, "Siguiente", nextIntent).build())

        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon)
        }
        val style = Notification.MediaStyle()
            .setShowActionsInCompactView(0, 1, 2)
        webMediaSession?.sessionToken?.let { style.setMediaSession(it) }
        builder.setStyle(style)
        return builder.build()
    }

    private fun playFromJson(raw: String) {
        val p = player ?: return
        try {
            val obj = JSONObject(raw)
            currentTrackObj = obj
            lastError = null
            val uriStr = obj.optString("streamUrl")
                .ifBlank { obj.optString("localPath") }
            if (uriStr.isBlank()) {
                lastError = "La pista no tiene URL ni ruta local válida."
                emitState()
                return
            }
            val title = obj.optString("title", "Sin título")
            val artist = obj.optString("artist", "")
            val album = obj.optString("album", "")
            val art = obj.optString("artworkUrl", "")

            val md = MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .setAlbumTitle(album)
                .apply {
                    if (art.isNotBlank()) setArtworkUri(Uri.parse(art))
                }
                .build()

            val item = MediaItem.Builder()
                .setUri(Uri.parse(uriStr))
                .setMediaMetadata(md)
                .build()

            p.setMediaItem(item)
            p.prepare()
            p.play()
            updateNotification()
            emitState()
        } catch (e: Exception) {
            lastError = e.localizedMessage ?: "Error cargando pista"
            emitState()
        }
    }

    private fun updateAudioEffectSession(newSessionId: Int) {
        if (announcedSessionId == newSessionId) return
        if (announcedSessionId > 0) {
            val close = Intent(AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION).apply {
                putExtra(AudioEffect.EXTRA_AUDIO_SESSION, announcedSessionId)
                putExtra(AudioEffect.EXTRA_PACKAGE_NAME, packageName)
            }
            sendBroadcast(close)
        }
        announcedSessionId = newSessionId
        currentAudioSessionId = newSessionId
        if (newSessionId > 0) {
            val open = Intent(AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION).apply {
                putExtra(AudioEffect.EXTRA_AUDIO_SESSION, newSessionId)
                putExtra(AudioEffect.EXTRA_PACKAGE_NAME, packageName)
                putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC)
            }
            sendBroadcast(open)
        }
    }

    private fun emitState() {
        val p = player ?: return
        val fmt = p.audioFormat
        val isLossless = currentTrackObj?.optJSONObject("formatInfo")?.optBoolean("lossless", false) ?: false
        val codec = fmt?.sampleMimeType?.substringAfter("/")?.uppercase()
            ?: currentTrackObj?.optJSONObject("formatInfo")?.optString("codec", "AUDIO")
            ?: "AUDIO"
        val bitDepth = when (fmt?.pcmEncoding) {
            C.ENCODING_PCM_24BIT, C.ENCODING_PCM_24BIT_BIG_ENDIAN -> 24
            C.ENCODING_PCM_32BIT, C.ENCODING_PCM_32BIT_BIG_ENDIAN, C.ENCODING_PCM_FLOAT -> 32
            C.ENCODING_PCM_16BIT, C.ENCODING_PCM_16BIT_BIG_ENDIAN -> 16
            else -> currentTrackObj?.optJSONObject("formatInfo")?.optInt("bitDepth", 0) ?: 0
        }

        val fmtJson = JSONObject()
            .put("codec", codec)
            .put("sampleRate", fmt?.sampleRate?.takeIf { it > 0 } ?: 44100)
            .put("bitDepth", if (bitDepth > 0) bitDepth else JSONObject.NULL)
            .put("bitrateKbps", if (fmt != null && fmt.bitrate > 0) fmt.bitrate / 1000 else JSONObject.NULL)
            .put("channels", fmt?.channelCount?.takeIf { it > 0 } ?: 2)
            .put("lossless", isLossless || codec.contains("FLAC") || codec.contains("ALAC"))
            .put("outputMode", "Media3 ExoPlayer")
            .put("lufsGainDb", 0.0)
            .put("outputDevice", "Android Audio (Session #${p.audioSessionId})")

        val stateObj = JSONObject()
            .put("track", currentTrackObj ?: JSONObject.NULL)
            .put("isPlaying", p.isPlaying)
            .put("positionMs", p.currentPosition.coerceAtLeast(0L))
            .put("durationMs", p.duration.takeIf { it > 0 } ?: currentTrackObj?.optLong("durationMs", 0L) ?: 0L)
            .put("volume", p.volume.toDouble())
            .put("lufsEnabled", false)
            .put("exclusiveMode", false)
            .put("companionMode", false)
            .put("formatInfo", fmtJson)
            .put("buffering", p.playbackState == Player.STATE_BUFFERING)
            .put("error", lastError ?: JSONObject.NULL)

        val json = stateObj.toString()
        lastStateJson = json
        stateCallback?.invoke(json)
    }

    private fun updateNotification() {
        val title = currentTrackObj?.optString("title", "AuraPlayer") ?: "AuraPlayer"
        val artist = currentTrackObj?.optString("artist", "") ?: ""
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification(title, artist, player?.isPlaying == true))
    }

    private fun buildNotification(title: String, artist: String, playing: Boolean): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val toggleIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, AuraPlaybackService::class.java).setAction(ACTION_TOGGLE),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(openIntent)
            .setOngoing(playing)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(
                if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
                if (playing) "Pausar" else "Reproducir",
                toggleIntent
            )
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Reproducción AuraPlayer",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Control multimedia persistente de AuraPlayer"
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(ch)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        mainHandler.removeCallbacks(ticker)
        releaseWakeLock()
        artExecutor.shutdownNow()
        webMediaSession?.release()
        webMediaSession = null
        updateAudioEffectSession(0)
        mediaSession?.release()
        mediaSession = null
        player?.release()
        player = null
        super.onDestroy()
    }
}
