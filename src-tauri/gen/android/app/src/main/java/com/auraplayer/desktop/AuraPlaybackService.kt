package com.auraplayer.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.audiofx.AudioEffect
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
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

/**
 * Foreground Hi-Res playback service backed by Media3 ExoPlayer.
 * Broadcasts clean AudioSessionId open/close intents so SoundPlus can apply external DSP
 * without double processing.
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
        const val EXTRA_TRACK_JSON = "track_json"
        const val EXTRA_SEEK_MS = "seek_ms"
        const val EXTRA_VOLUME = "volume"

        @Volatile var currentAudioSessionId: Int = 0
        @Volatile var lastStateJson: String = "{}"
        @Volatile var stateCallback: ((String) -> Unit)? = null
        @Volatile var spectrumCallback: ((String) -> Unit)? = null
        @Volatile var endedCallback: (() -> Unit)? = null

        fun sendCommand(ctx: Context, intent: Intent) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent)
            } else {
                ctx.startService(intent)
            }
        }
    }

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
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
                    mainHandler.removeCallbacks(ticker)
                    mainHandler.post(ticker)
                }
                emitState()
                updateNotification()
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_ENDED) {
                    endedCallback?.invoke()
                }
                emitState()
                updateNotification()
            }

            override fun onPlayerError(error: PlaybackException) {
                lastError = error.localizedMessage ?: "Error de reproducción ExoPlayer"
                emitState()
            }
        })

        player = exo
        mediaSession = MediaSession.Builder(this, exo).build()
        updateAudioEffectSession(exo.audioSessionId)
        startForeground(NOTIF_ID, buildNotification("AuraPlayer", "Listo para escuchar", false))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY_JSON -> {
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
                player?.stop()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        return START_STICKY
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
        updateAudioEffectSession(0)
        mediaSession?.release()
        mediaSession = null
        player?.release()
        player = null
        super.onDestroy()
    }
}
