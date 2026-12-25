package com.auraplayer.desktop

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject

object LocalMediaScanner {
    fun scan(ctx: Context): String {
        val out = JSONArray()
        val uri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.DISPLAY_NAME
        )
        val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0"
        val sort = "${MediaStore.Audio.Media.ARTIST} ASC, ${MediaStore.Audio.Media.TITLE} ASC"

        try {
            ctx.contentResolver.query(uri, projection, selection, null, sort)?.use { c ->
                val idCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                val titleCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
                val artistCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
                val albumCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
                val albumIdCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID)
                val durCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                val mimeCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
                val nameCol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)

                val albumArtBase = Uri.parse("content://media/external/audio/albumart")
                while (c.moveToNext()) {
                    val id = c.getLong(idCol)
                    val title = c.getString(titleCol) ?: c.getString(nameCol) ?: "Sin título"
                    val artist = c.getString(artistCol)?.takeIf { it != "<unknown>" } ?: "Artista desconocido"
                    val album = c.getString(albumCol) ?: "Biblioteca Local"
                    val albumId = c.getLong(albumIdCol)
                    val durMs = c.getLong(durCol).coerceAtLeast(0L)
                    val mime = (c.getString(mimeCol) ?: "").lowercase()
                    val name = (c.getString(nameCol) ?: "").lowercase()
                    val contentUri = ContentUris.withAppendedId(uri, id).toString()
                    val artUri = ContentUris.withAppendedId(albumArtBase, albumId).toString()

                    val ext = name.substringAfterLast('.', "")
                    val lossless = mime.contains("flac") || mime.contains("wav") || mime.contains("alac") ||
                        ext in listOf("flac", "wav", "alac", "aiff")
                    val codec = when {
                        mime.contains("flac") || ext == "flac" -> "FLAC"
                        mime.contains("wav") || ext == "wav" -> "WAV"
                        mime.contains("alac") || ext == "alac" -> "ALAC"
                        mime.contains("ogg") || mime.contains("vorbis") -> "OGG"
                        mime.contains("opus") -> "OPUS"
                        mime.contains("mp4") || mime.contains("aac") || ext == "m4a" -> "AAC"
                        else -> "MP3"
                    }

                    val fmt = JSONObject()
                        .put("codec", codec)
                        .put("sampleRate", 44100)
                        .put("bitDepth", if (lossless) 16 else JSONObject.NULL)
                        .put("bitrateKbps", JSONObject.NULL)
                        .put("channels", 2)
                        .put("lossless", lossless)
                        .put("outputMode", "Media3 ExoPlayer")
                        .put("lufsGainDb", 0.0)
                        .put("outputDevice", "Android Audio")

                    out.put(
                        JSONObject()
                            .put("id", "android-local-$id")
                            .put("title", title)
                            .put("artist", artist)
                            .put("album", album)
                            .put("durationMs", durMs)
                            .put("source", "local")
                            .put("streamUrl", contentUri)
                            .put("localPath", contentUri)
                            .put("artworkUrl", artUri)
                            .put("animatedArtworkUrl", JSONObject.NULL)
                            .put("formatInfo", fmt)
                            .put("isLive", false)
                            .put("providerLabel", if (lossless) "Local Hi-Res" else "Local")
                            .put("archiveIdentifier", JSONObject.NULL)
                            .put("youtubeVideoId", JSONObject.NULL)
                    )
                }
            }
        } catch (_: Exception) {
            // Permission denied or empty MediaStore
        }
        return out.toString()
    }
}
