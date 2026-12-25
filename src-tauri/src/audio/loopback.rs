use crate::models::SpectrumFrame;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
pub fn start_loopback_thread(
    app: AppHandle,
    active: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
) {
    use crate::audio::fft::SpectrumAnalyzer;
    use std::thread;
    use std::time::{Duration, Instant};
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::*;

    thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let mut was_running = false;
        let mut audio_client: Option<IAudioClient> = None;
        let mut capture_client: Option<IAudioCaptureClient> = None;
        let mut mix_channels: usize = 2;
        let mut mix_sr: u32 = 48_000;
        let mut is_float: bool = true;
        let mut analyzer = SpectrumAnalyzer::new(48_000);
        let mut last_emit = Instant::now();

        while !stop.load(Ordering::Relaxed) {
            let should_run = active.load(Ordering::Relaxed);
            if !should_run {
                if was_running {
                    if let Some(ref client) = audio_client {
                        let _ = client.Stop();
                    }
                    capture_client = None;
                    audio_client = None;
                    was_running = false;
                }
                thread::sleep(Duration::from_millis(80));
                continue;
            }

            if !was_running {
                let init_res: windows::core::Result<(IAudioClient, IAudioCaptureClient, usize, u32, bool)> = (|| {
                    let enumerator: IMMDeviceEnumerator =
                        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                    let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?;
                    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
                    let mix_ptr = client.GetMixFormat()?;
                    if mix_ptr.is_null() {
                        return Err(windows::core::Error::from_win32());
                    }
                    let wf = *mix_ptr;
                    let ch = wf.nChannels as usize;
                    let sr = wf.nSamplesPerSec;
                    let float_fmt = wf.wFormatTag == 3 || (wf.wFormatTag == 0xFFFE && wf.wBitsPerSample == 32);
                    // 100ms buffer in 100ns units
                    let hns_dur = 1_000_000i64;
                    client.Initialize(
                        AUDCLNT_SHAREMODE_SHARED,
                        AUDCLNT_STREAMFLAGS_LOOPBACK,
                        hns_dur,
                        0,
                        mix_ptr,
                        None,
                    )?;
                    CoTaskMemFree(Some(mix_ptr as *const _));
                    let cap: IAudioCaptureClient = client.GetService()?;
                    client.Start()?;
                    Ok((client, cap, ch.max(1), sr.max(8000), float_fmt))
                })();

                match init_res {
                    Ok((c, cap, ch, sr, fl)) => {
                        audio_client = Some(c);
                        capture_client = Some(cap);
                        mix_channels = ch;
                        mix_sr = sr;
                        is_float = fl;
                        analyzer.set_sample_rate(sr);
                        was_running = true;
                    }
                    Err(_) => {
                        // Degrade gracefully when loopback isn't supported.
                        thread::sleep(Duration::from_millis(500));
                        continue;
                    }
                }
            }

            if let Some(ref cap) = capture_client {
                let mut pushed_any = false;
                loop {
                    let packet_len = match cap.GetNextPacketSize() {
                        Ok(n) => n,
                        Err(_) => {
                            was_running = false;
                            audio_client = None;
                            capture_client = None;
                            break;
                        }
                    };
                    if packet_len == 0 {
                        break;
                    }
                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut frames: u32 = 0;
                    let mut flags: u32 = 0;
                    if cap
                        .GetBuffer(&mut data_ptr, &mut frames, &mut flags, None, None)
                        .is_err()
                    {
                        break;
                    }
                    let silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                    if !silent && !data_ptr.is_null() && frames > 0 {
                        let mut mono = Vec::with_capacity(frames as usize);
                        if is_float {
                            let slice = std::slice::from_raw_parts(
                                data_ptr as *const f32,
                                frames as usize * mix_channels,
                            );
                            for chunk in slice.chunks_exact(mix_channels) {
                                let sum: f32 = chunk.iter().copied().sum();
                                mono.push(sum / mix_channels as f32);
                            }
                        } else {
                            let slice = std::slice::from_raw_parts(
                                data_ptr as *const i16,
                                frames as usize * mix_channels,
                            );
                            for chunk in slice.chunks_exact(mix_channels) {
                                let sum: f32 = chunk.iter().map(|&v| v as f32 / 32768.0).sum();
                                mono.push(sum / mix_channels as f32);
                            }
                        }
                        analyzer.push_mono(&mono);
                        pushed_any = true;
                    }
                    let _ = cap.ReleaseBuffer(frames);
                }

                if last_emit.elapsed() >= Duration::from_millis(22) {
                    let frame: SpectrumFrame = if pushed_any {
                        analyzer.compute()
                    } else {
                        analyzer.decay_frame()
                    };
                    let _ = app.emit("audio:spectrum", &frame);
                    last_emit = Instant::now();
                }
            }

            thread::sleep(Duration::from_millis(12));
            let _ = mix_sr;
        }

        if let Some(ref client) = audio_client {
            let _ = client.Stop();
        }
        CoUninitialize();
    });
}

#[cfg(not(windows))]
pub fn start_loopback_thread(
    _app: AppHandle,
    _active: Arc<AtomicBool>,
    _stop: Arc<AtomicBool>,
) {
}
