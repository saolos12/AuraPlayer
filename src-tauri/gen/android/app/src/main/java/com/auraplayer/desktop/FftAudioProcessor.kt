package com.auraplayer.desktop

import android.os.SystemClock
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure-Kotlin Media3 AudioProcessor executing a 1024-pt Hann-windowed radix-2 FFT
 * directly on PCM frames prior to AudioTrack output — zero RECORD_AUDIO permission needed.
 */
@UnstableApi
class FftAudioProcessor(
    private val onSpectrum: (bands: FloatArray, bass: Float, mid: Float, treble: Float, energy: Float) -> Unit
) : BaseAudioProcessor() {

    private val fftSize = 1024
    private val numBands = 48
    private val window = FloatArray(fftSize) { i ->
        (0.5 * (1.0 - cos(2.0 * PI * i / (fftSize - 1)))).toFloat()
    }
    private val ring = FloatArray(fftSize)
    private var ringPos = 0
    private val real = DoubleArray(fftSize)
    private val imag = DoubleArray(fftSize)
    private val smoothed = FloatArray(numBands)
    private var lastEmitMs = 0L

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        return if (inputAudioFormat.encoding == C.ENCODING_PCM_16BIT ||
            inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        ) {
            inputAudioFormat
        } else {
            AudioProcessor.AudioFormat.NOT_SET
        }
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val pos = inputBuffer.position()
        val limit = inputBuffer.limit()
        val size = limit - pos
        if (size <= 0) return

        // Copy through untouched for bit-clean downstream AudioTrack playback.
        val out = replaceOutputBuffer(size)
        val readView = inputBuffer.duplicate()
        out.put(inputBuffer)
        out.flip()

        val channels = max(1, inputAudioFormat.channelCount)
        if (inputAudioFormat.encoding == C.ENCODING_PCM_16BIT) {
            val frames = size / (2 * channels)
            for (f in 0 until frames) {
                var sum = 0f
                for (ch in 0 until channels) {
                    val idx = pos + (f * channels + ch) * 2
                    if (idx + 1 < limit) {
                        val s = readView.getShort(idx).toFloat() / 32768f
                        sum += s
                    }
                }
                pushSample(sum / channels)
            }
        } else if (inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT) {
            val frames = size / (4 * channels)
            for (f in 0 until frames) {
                var sum = 0f
                for (ch in 0 until channels) {
                    val idx = pos + (f * channels + ch) * 4
                    if (idx + 3 < limit) {
                        sum += readView.getFloat(idx)
                    }
                }
                pushSample(sum / channels)
            }
        }

        val now = SystemClock.elapsedRealtime()
        if (now - lastEmitMs >= 28L) {
            lastEmitMs = now
            computeAndEmit(inputAudioFormat.sampleRate.coerceAtLeast(8000))
        }
    }

    private fun pushSample(s: Float) {
        ring[ringPos] = s
        ringPos = (ringPos + 1) % fftSize
    }

    private fun computeAndEmit(sampleRate: Int) {
        for (i in 0 until fftSize) {
            val idx = (ringPos + i) % fftSize
            real[i] = (ring[idx] * window[i]).toDouble()
            imag[i] = 0.0
        }
        fftRadix2(real, imag)

        val nyquist = sampleRate / 2.0
        val minFreq = 24.0
        val maxFreq = min(18000.0, nyquist * 0.96)
        val half = fftSize / 2
        val norm = 2.0 / fftSize

        for (b in 0 until numBands) {
            val t0 = b.toDouble() / numBands
            val t1 = (b + 1).toDouble() / numBands
            val f0 = minFreq * (maxFreq / minFreq).pow(t0)
            val f1 = minFreq * (maxFreq / minFreq).pow(t1)
            val k0 = floor(f0 / nyquist * half).toInt().coerceIn(1, half - 1)
            val k1 = floor(f1 / nyquist * half).toInt().coerceIn(k0 + 1, half)

            var peak = 0.0
            var sumSq = 0.0
            val count = (k1 - k0).toDouble()
            for (k in k0 until k1) {
                val mag = sqrt(real[k] * real[k] + imag[k] * imag[k]) * norm
                if (mag > peak) peak = mag
                sumSq += mag * mag
            }
            val rms = sqrt(sumSq / count)
            val valMag = peak * 0.55 + rms * 0.45
            val tilt = 1.0 + t0 * 0.85
            val db = 20.0 * log10(valMag * tilt + 1e-6)
            val mapped = ((db + 64.0) / 58.0).toFloat().coerceIn(0f, 1f)

            val prev = smoothed[b]
            smoothed[b] = if (mapped > prev) {
                prev + (mapped - prev) * 0.62f
            } else {
                prev + (mapped - prev) * 0.24f
            }
        }

        var bass = 0f
        for (i in 0 until 8) bass += smoothed[i]
        bass /= 8f

        var mid = 0f
        for (i in 8 until 26) mid += smoothed[i]
        mid /= 18f

        var treble = 0f
        for (i in 26 until numBands) treble += smoothed[i]
        treble /= 22f

        val energy = (bass * 0.50f + mid * 0.34f + treble * 0.16f).coerceIn(0f, 1f)
        onSpectrum(smoothed.copyOf(), bass, mid, treble, energy)
    }

    private fun fftRadix2(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val tr = re[i]; re[i] = re[j]; re[j] = tr
                val ti = im[i]; im[i] = im[j]; im[j] = ti
            }
        }
        var len = 2
        while (len <= n) {
            val ang = -2.0 * PI / len
            val wlenR = cos(ang)
            val wlenI = sin(ang)
            var i = 0
            while (i < n) {
                var wR = 1.0
                var wI = 0.0
                val half = len / 2
                for (k in 0 until half) {
                    val uR = re[i + k]
                    val uI = im[i + k]
                    val vR = re[i + k + half] * wR - im[i + k + half] * wI
                    val vI = re[i + k + half] * wI + im[i + k + half] * wR
                    re[i + k] = uR + vR
                    im[i + k] = uI + vI
                    re[i + k + half] = uR - vR
                    im[i + k + half] = uI - vI
                    val nextWR = wR * wlenR - wI * wlenI
                    wI = wR * wlenI + wI * wlenR
                    wR = nextWR
                }
                i += len
            }
            len = len shl 1
        }
    }
}
