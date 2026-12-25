import { convertFileSrc } from '@tauri-apps/api/core';
import type { AudioFormatInfo } from '../types';

export function formatTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function resolveMediaSrc(raw?: string | null): string | null {
  if (!raw) return null;
  if (
    raw.startsWith('http://') ||
    raw.startsWith('https://') ||
    raw.startsWith('data:') ||
    raw.startsWith('blob:') ||
    raw.startsWith('asset:')
  ) {
    return raw;
  }
  try {
    return convertFileSrc(raw);
  } catch {
    return null;
  }
}

export function formatTechnicalBadge(info?: AudioFormatInfo | null, isLive?: boolean, companion?: boolean): string {
  if (companion) return 'Acompañante · SMTC';
  if (isLive) {
    const codec = info?.codec || 'STREAM';
    const br = info?.bitrateKbps ? ` · ${info.bitrateKbps} kbps` : '';
    return `LIVE · ${codec}${br}`;
  }
  if (!info) return '';
  const parts: string[] = [info.codec];
  if (info.bitDepth) parts.push(`${info.bitDepth}-bit`);
  if (info.sampleRate > 0) {
    const khz = info.sampleRate / 1000;
    parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
  }
  if (!info.lossless && info.bitrateKbps) {
    parts.push(`${info.bitrateKbps} kbps`);
  }
  if (info.lossless) {
    parts.push('Lossless');
  }
  return parts.join(' · ');
}

export function friendlyAppName(appId: string): string {
  if (!appId) return 'App externa';
  const lower = appId.toLowerCase();
  if (lower.includes('spotify')) return 'Spotify';
  if (lower.includes('tidal')) return 'TIDAL';
  if (lower.includes('apple')) return 'Apple Music';
  if (lower.includes('chrome')) return 'Chrome';
  if (lower.includes('edge')) return 'Edge';
  if (lower.includes('firefox')) return 'Firefox';
  if (lower.includes('vlc')) return 'VLC';
  return appId.split('!')[0].split('.').pop() || appId;
}
