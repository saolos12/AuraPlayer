package com.auraplayer.desktop

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.audiofx.Visualizer
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Optional Android Visualizer wrapper attached to output mix session 0 so WebView/YouTube
 * playback drives real 48-band FFT visuals in RAM without recording or storing any audio.
 */
class SystemVisualizer(
    private val context: Context,
    private val onSpectrum: (String) -> Unit
) {
    private var visualizer: Visualizer? = null
    private val numBands = 48
    private val smoothed = FloatArray(numBands)
    private var lastEmitMs = 0L

    fun hasPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    @Synchronized
    fun setActive(enabled: Boolean) {
        if (!enabled) {
            release()
            return
        }
        if (visualizer != null || !hasPermission()) return
        try {
            val v = Visualizer(0)
            val range = Visualizer.getCaptureSizeRange()
            v.captureSize = if (range.size >= 2) range[1].coerceAtMost(1024) else 512
            v.setDataCaptureListener(
                object : Visualizer.OnDataCaptureListener {
                    override fun onWaveFormDataCapture(
                        visualizer: Visualizer?,
                        waveform: ByteArray?,
                        samplingRate: Int
                    ) {
                        // Unused: FFT listener drives visuals.
                    }

                    override fun onFftDataCapture(
                        visualizer: Visualizer?,
                        fft: ByteArray?,
                        samplingRate: Int
                    ) {
                        if (fft == null || fft.size < 8) return
                        val now = SystemClock.elapsedRealtime()
                        if (now - lastEmitMs < 28L) return
                        lastEmitMs = now
                        emitSpectrum(fft, samplingRate.coerceAtLeast(8000000))
                    }
                },
                (Visualizer.getMaxCaptureRate() / 2).coerceAtLeast(10000),
                false,
                true
            )
            v.enabled = true
            visualizer = v
            Log.i("AuraVis", "SystemVisualizer started")
        } catch (e: Exception) {
            Log.w("AuraVis", "SystemVisualizer unavailable: ${e.message}")
            release()
        }
    }

    private fun emitSpectrum(fft: ByteArray, milliHz: Int) {
        val bins = fft.size / 2
        if (bins < 4) return
        val sampleRateHz = milliHz / 1000.0
        val nyquist = max(4000.0, sampleRateHz / 2.0)
        val minFreq = 32.0
        val maxFreq = min(16000.0, nyquist * 0.92)
        val ratio = maxFreq / minFreq

        val bands = JSONArray()
        var bass = 0f
        var mid = 0f
        var treble = 0f
        var energy = 0f

        for (b in 0 until numBands) {
            val f0 = minFreq * ratio.pow(b.toDouble() / numBands)
            val f1 = minFreq * ratio.pow((b + 1).toDouble() / numBands)
            val i0 = (f0 / nyquist * bins).toInt().coerceIn(1, bins - 1)
            val i1 = max(i0, (f1 / nyquist * bins).toInt().coerceIn(1, bins - 1))

            var magSum = 0.0
            var count = 0
            for (k in i0..i1) {
                val re = fft[2 * k].toDouble()
                val im = fft[2 * k + 1].toDouble()
                magSum += hypot(re, im)
                count++
            }
            val raw = if (count > 0) (magSum / count) / 48.0 else 0.0
            val mapped = (ln(1.0 + raw * 4.5) / ln(5.5)).toFloat().coerceIn(0f, 1f)
            val prev = smoothed[b]
            val kSmooth = if (mapped > prev) 0.58f else 0.24f
            val cur = prev + (mapped - prev) * kSmooth
            smoothed[b] = cur
            bands.put(cur.toDouble())

            if (b < 10) bass += cur
            else if (b < 28) mid += cur
            else treble += cur
            energy += cur
        }

        bass = (bass / 10f).coerceIn(0f, 1f)
        mid = (mid / 18f).coerceIn(0f, 1f)
        treble = (treble / 20f).coerceIn(0f, 1f)
        energy = (energy / numBands).coerceIn(0f, 1f)

        val payload = JSONObject()
            .put("bands", bands)
            .put("bass", bass.toDouble())
            .put("mid", mid.toDouble())
            .put("treble", treble.toDouble())
            .put("energy", energy.toDouble())
            .toString()
        onSpectrum(payload)
    }

    @Synchronized
    fun release() {
        val v = visualizer ?: return
        visualizer = null
        try {
            v.enabled = false
        } catch (_: Exception) {
        }
        try {
            v.release()
        } catch (_: Exception) {
        }
    }
}
