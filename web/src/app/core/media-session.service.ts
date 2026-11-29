import { Injectable, effect, inject } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import {
  ActionHandler,
  MediaSession,
  MediaSessionAction,
} from '@capgo/capacitor-media-session';
import { ApiService } from './api.service';
import { Track } from './models';
import { PlayerService } from './player.service';

/**
 * Mirrors the web player into the system media session so the notification
 * shade, lock screen, headset buttons, and Bluetooth controls can pause, skip,
 * and seek the same server-side queue.
 *
 * Audio itself stays in the WebView; this is a controller plus metadata.
 */
@Injectable({ providedIn: 'root' })
export class MediaSessionService {
  private readonly player = inject(PlayerService);
  private readonly api = inject(ApiService);
  private readonly native = Capacitor.isNativePlatform();

  private started = false;
  private lastTrackId: string | null = null;
  private lastPlaybackState: 'none' | 'paused' | 'playing' = 'none';
  private lastPositionAt = 0;

  constructor() {
    if (!this.native) return;

    effect(() => {
      const track = this.player.current();
      const playing = this.player.isPlaying();
      void this.syncState(track, playing);
    });

    effect(() => {
      const position = this.player.position();
      const duration = this.player.duration();
      void this.syncPosition(position, duration);
    });
  }

  async start(): Promise<void> {
    if (!this.native || this.started) return;
    this.started = true;

    const handlers: Array<[MediaSessionAction, ActionHandler]> = [
      ['play', () => this.resume()],
      ['pause', () => this.pause()],
      ['nexttrack', () => void this.player.next()],
      ['previoustrack', () => void this.player.previous()],
      ['stop', () => this.pause()],
      [
        'seekto',
        (details) => {
          if (details.seekTime != null) void this.player.seek(details.seekTime);
        },
      ],
    ];

    for (const [action, handler] of handlers) {
      // Registration resolves on the first native action, not immediately, so
      // these promises are intentionally not awaited.
      void MediaSession.setActionHandler({ action }, handler).catch(() => {});
    }

    await this.syncState(this.player.current(), this.player.isPlaying());
  }

  async stop(): Promise<void> {
    if (!this.native) return;
    this.started = false;
    this.lastTrackId = null;
    this.lastPlaybackState = 'none';
    await MediaSession.setPlaybackState({ playbackState: 'none' }).catch(
      () => {},
    );
  }

  private resume(): void {
    if (!this.player.isPlaying()) void this.player.togglePlay();
  }

  private pause(): void {
    if (this.player.isPlaying()) void this.player.togglePlay();
  }

  private async syncState(track: Track | null, playing: boolean): Promise<void> {
    if (!this.native) return;
    try {
      if (!track) {
        if (this.lastPlaybackState !== 'none') {
          this.lastPlaybackState = 'none';
          await MediaSession.setPlaybackState({ playbackState: 'none' });
        }
        return;
      }

      if (track.id !== this.lastTrackId) {
        this.lastTrackId = track.id;
        await MediaSession.setMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album || undefined,
          artwork: track.artworkUrl
            ? [{ src: this.api.url(track.artworkUrl) }]
            : undefined,
        });
      }

      const state = playing ? 'playing' : 'paused';
      if (state !== this.lastPlaybackState) {
        this.lastPlaybackState = state;
        await MediaSession.setPlaybackState({ playbackState: state });
      }
    } catch {
      // A missing or denied media session must never break playback.
    }
  }

  private async syncPosition(
    position: number,
    duration: number,
  ): Promise<void> {
    if (!this.native || !this.player.current()) return;
    const now = Date.now();
    if (now - this.lastPositionAt < 5000) return;
    this.lastPositionAt = now;
    const total = Math.max(duration, 1);
    await MediaSession.setPositionState({
      duration: total,
      position: Math.min(Math.max(position, 0), total),
      playbackRate: 1,
    }).catch(() => {});
  }
}
