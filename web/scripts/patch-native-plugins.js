#!/usr/bin/env node
/**
 * Small, checked-in fixups for native plugin sources.
 *
 * The media-session plugin builds its notification intents with
 * ACTION_PLAY_PAUSE combined with ACTION_PLAY/ACTION_PAUSE. On several Android
 * versions that toggle is resolved against a stale session state, so tapping
 * pause can dispatch play (or the reverse). Use the explicit action instead.
 *
 * This runs after every install, is idempotent, and does nothing when the
 * dependency is absent or already patched.
 */
const fs = require('fs');
const path = require('path');

const file = path.join(
  __dirname,
  '..',
  'node_modules',
  '@capgo',
  'capacitor-media-session',
  'android',
  'src',
  'main',
  'java',
  'com',
  'capgo',
  'mediasession',
  'MediaSessionService.java',
);

if (!fs.existsSync(file)) process.exit(0);

const source = fs.readFileSync(file, 'utf8');
const patched = source
  .replaceAll(
    'PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_PLAY',
    'PlaybackStateCompat.ACTION_PLAY',
  )
  .replaceAll(
    'PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_PAUSE',
    'PlaybackStateCompat.ACTION_PAUSE',
  );

if (patched !== source) {
  fs.writeFileSync(file, patched);
  console.log('[patch-native-plugins] media session pause/play intents hardened');
}
