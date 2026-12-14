/**
 * Alert Notification Service
 * --------------------------
 * Service UUID: 0x1811
 * Characteristic: Alert Status (0x2A3F)
 *
 * Value: UInt16 bitmask. Source reads use BE and Source notifications use LE.
 */

import { Buffer } from "buffer";
import {
  ALERT_NOTIFICATION_UUID,
  ALERT_STATUS_UUID,
} from "./bleUuidLabels";

import {
  readUint16BECharacteristic,
  monitorUint16LECharacteristic
} from "./bleService";

/**
 * Read Alert Status once
 * @param {object} device
 * @returns {number|null}
 */
export async function readAlertStatus(device) {
  if (!device) {
    console.log("[AlertService] ❌ No device");
    return null;
  }

  try {
    console.log("[AlertService] 📖 Reading alert status...");

    const value = await readUint16BECharacteristic(
      device,
      ALERT_NOTIFICATION_UUID,
      ALERT_STATUS_UUID
    );

    if (value === null) {
      console.log("[AlertService] ⚠️ Alert status is null");
      return null;
    }

    console.log("[AlertService] ✅ Alert status =", value);
    return value;
  } catch (err) {
    console.log(
      "[AlertService] ❌ Failed to read alert status:",
      err.message
    );
    return null;
  }
}

/**
 * Start Alert Status NOTIFY
 * Ownership: COMPONENT
 *
 * @param {object} device
 * @param {function} onValue callback(newValue)
 * @returns {object|null} subscription (call .remove() to stop)
 */
export function startAlertStatusNotify(device, onValue) {
  if (!device) {
    console.log("[AlertService] ❌ No device");
    return null;
  }

  console.log("[AlertService] 🔔 Starting alert notify");

  return monitorUint16LECharacteristic(
    device,
    ALERT_NOTIFICATION_UUID,
    ALERT_STATUS_UUID,
    onValue
  );
}

export function startSourceAlertStatusNotify(device, onValue, onError) {
  return device.monitorCharacteristicForService(
    ALERT_NOTIFICATION_UUID,
    ALERT_STATUS_UUID,
    (error, characteristic) => {
      if (error) return onError(error.message);
      const bytes = Buffer.from(characteristic?.value || "", "base64");
      if (bytes.length !== 2) return onError("Invalid Source alert status payload");
      onValue(bytes.readUInt16LE(0));
    },
  );
}
