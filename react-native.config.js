/**
 * Leave out native modules that expo-router pulls in but this app never uses
 * (the release JS bundle contains none of them). Smaller APK, same features.
 * If you start using Reanimated / Gesture Handler / Worklets, delete the entry.
 */
const unused = ['react-native-reanimated', 'react-native-worklets', 'react-native-gesture-handler'];

module.exports = {
  dependencies: Object.fromEntries(unused.map((name) => [name, { platforms: { android: null, ios: null } }])),
};
