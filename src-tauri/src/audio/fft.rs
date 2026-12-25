use crate::models::SpectrumFrame;
use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};
use std::f32::consts::PI;
use std::sync::Arc;

pub const FFT_SIZE: usize = 1024;
pub const NUM_BANDS: usize = 48;

pub struct SpectrumAnalyzer {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    ring: Vec<f32>,
    ring_pos: usize,
    scratch: Vec<Complex<f32>>,
    smoothed: [f32; NUM_BANDS],
    sample_rate: u32,
}

impl SpectrumAnalyzer {
    pub fn new(sample_rate: u32) -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);
        let window = (0..FFT_SIZE)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE as f32 - 1.0)).cos()))
            .collect();
        Self {
            fft,
            window,
            ring: vec![0.0; FFT_SIZE],
            ring_pos: 0,
            scratch: vec![Complex::new(0.0, 0.0); FFT_SIZE],
            smoothed: [0.0; NUM_BANDS],
            sample_rate: sample_rate.max(8000),
        }
    }

    pub fn set_sample_rate(&mut self, sr: u32) {
        if sr >= 8000 {
            self.sample_rate = sr;
        }
    }

    pub fn push_mono(&mut self, samples: &[f32]) {
        for &s in samples {
            self.ring[self.ring_pos] = s;
            self.ring_pos = (self.ring_pos + 1) % FFT_SIZE;
        }
    }

    pub fn decay_frame(&mut self) -> SpectrumFrame {
        for b in self.smoothed.iter_mut() {
            *b *= 0.86;
            if *b < 0.002 {
                *b = 0.0;
            }
        }
        self.build_frame()
    }

    pub fn compute(&mut self) -> SpectrumFrame {
        for i in 0..FFT_SIZE {
            let idx = (self.ring_pos + i) % FFT_SIZE;
            self.scratch[i] = Complex::new(self.ring[idx] * self.window[i], 0.0);
        }
        self.fft.process(&mut self.scratch);

        let nyquist = self.sample_rate as f32 / 2.0;
        let min_freq = 24.0_f32;
        let max_freq = 18_000.0_f32.min(nyquist * 0.96);
        let half = FFT_SIZE / 2;
        let norm = 2.0 / FFT_SIZE as f32;

        for b in 0..NUM_BANDS {
            let t0 = b as f32 / NUM_BANDS as f32;
            let t1 = (b + 1) as f32 / NUM_BANDS as f32;
            let f0 = min_freq * (max_freq / min_freq).powf(t0);
            let f1 = min_freq * (max_freq / min_freq).powf(t1);
            let mut k0 = (f0 / nyquist * half as f32).floor() as usize;
            let mut k1 = (f1 / nyquist * half as f32).ceil() as usize;
            k0 = k0.clamp(1, half - 1);
            k1 = k1.clamp(k0 + 1, half);

            let mut peak = 0.0_f32;
            let mut sum_sq = 0.0_f32;
            let count = (k1 - k0) as f32;
            for k in k0..k1 {
                let mag = self.scratch[k].norm() * norm;
                if mag > peak {
                    peak = mag;
                }
                sum_sq += mag * mag;
            }
            let rms = (sum_sq / count).sqrt();
            let val = peak * 0.55 + rms * 0.45;
            // Subtle high-frequency tilt compensation so treble feels alive.
            let tilt = 1.0 + t0 * 0.85;
            let db = 20.0 * (val * tilt + 1e-6).log10();
            let mapped = ((db + 64.0) / 58.0).clamp(0.0, 1.0);

            let prev = self.smoothed[b];
            self.smoothed[b] = if mapped > prev {
                prev + (mapped - prev) * 0.62
            } else {
                prev + (mapped - prev) * 0.24
            };
        }

        self.build_frame()
    }

    fn build_frame(&self) -> SpectrumFrame {
        let bass = self.smoothed[0..8].iter().copied().sum::<f32>() / 8.0;
        let mid = self.smoothed[8..26].iter().copied().sum::<f32>() / 18.0;
        let treble = self.smoothed[26..48].iter().copied().sum::<f32>() / 22.0;
        let energy = (bass * 0.50 + mid * 0.34 + treble * 0.16).clamp(0.0, 1.0);
        SpectrumFrame {
            bands: self.smoothed.to_vec(),
            bass,
            mid,
            treble,
            energy,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sine_wave_concentrates_in_expected_band() {
        let sr = 48_000;
        let mut analyzer = SpectrumAnalyzer::new(sr);
        let freq = 100.0_f32;
        let samples: Vec<f32> = (0..FFT_SIZE * 2)
            .map(|i| 0.8 * (2.0 * PI * freq * i as f32 / sr as f32).sin())
            .collect();
        analyzer.push_mono(&samples);
        let frame = analyzer.compute();
        assert_eq!(frame.bands.len(), NUM_BANDS);
        assert!(frame.bass > frame.treble, "bass {} should exceed treble {}", frame.bass, frame.treble);
        assert!(frame.energy > 0.25, "energy {} should be significant", frame.energy);
    }

    #[test]
    fn silence_decays_to_zero() {
        let mut analyzer = SpectrumAnalyzer::new(48_000);
        let frame = analyzer.compute();
        assert_eq!(frame.bands.len(), NUM_BANDS);
        assert!(frame.energy < 0.01);
    }
}
