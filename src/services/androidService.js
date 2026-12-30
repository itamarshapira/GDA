import { PermissionsAndroid, Platform } from "react-native";

/**
 * מבקש הרשאות BLE ומיקום (כנדרש לפי גרסת אנדרואיד)
 */
export async function requestBlePermissions() {
  try {
    // באנדרואיד בלבד נדרשות בקשות הרשאה
    if (Platform.OS === "android") {
      const permissions = [
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        // Android 12+ requires coarse and fine in the same runtime request.
        // Approximate-only access still does not satisfy the existing fine check.
        PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      ];

      const results = await PermissionsAndroid.requestMultiple(permissions);

      // בודקים אם כולן מאושרות
      const allGranted = Object.values(results).every(
        (status) => status === PermissionsAndroid.RESULTS.GRANTED
      );

      if (allGranted) {
        if (__DEV__) console.log(" All BLE permissions granted!");
        return true;
      } else {
        if (__DEV__) console.log(" Some permissions denied:", results);
        return false;
      }
    } else {
      if (__DEV__) console.log("iOS automatically handles BLE permissions.");
      return true;
    }
  } catch (error) {
    console.error("Error requesting BLE permissions:", error);
    return false;
  }
}
