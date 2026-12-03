/**
 * Adds the Google Maps keys at build time from EAS environment variables, so they are never
 * committed. Without them the app builds exactly as before: Apple Maps on iPhone and
 * OpenStreetMap on Android (the app checks for the key before drawing Google Maps).
 *
 * - GOOGLE_MAPS_ANDROID_API_KEY: Google Maps on Android (Maps SDK for Android, free). Restrict the
 *   key to package com.riogps.app and the Play signing SHA-1.
 * - GOOGLE_MAPS_IOS_API_KEY: Google Maps on iPhone, only for the Google package (Maps SDK for iOS,
 *   free). Restrict the key to bundle id com.riogps.app. Adds the Google Maps SDK to the iOS build.
 */
module.exports = ({ config }) => {
  const androidKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  const iosKey = process.env.GOOGLE_MAPS_IOS_API_KEY;
  // Expo removes android.config / ios.config from the manifest the app can read, so the app learns
  // which Google maps it can draw from these flags (true/false only, never the key).
  const next = { ...config, extra: { ...config.extra, googleMapsAndroid: Boolean(androidKey), googleMapsIos: Boolean(iosKey) } };
  if (androidKey) {
    next.android = { ...next.android, config: { ...(next.android && next.android.config), googleMaps: { apiKey: androidKey } } };
  }
  if (iosKey) {
    next.ios = { ...next.ios, config: { ...(next.ios && next.ios.config), googleMapsApiKey: iosKey } };
    next.plugins = [...(next.plugins || []), ["react-native-maps", { iosGoogleMapsApiKey: iosKey }]];
  }
  return next;
};
