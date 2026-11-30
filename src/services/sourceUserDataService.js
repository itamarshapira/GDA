// src/services/sourceUserDataService.js

import {
  SOURCE_USER_DATA_UUID,
  SOURCE_FUNCTION_CONTROL_UUID,
  SOURCE_PAIRING_DEVICE_NAME_UUID,
} from "./bleUuidLabels";

import {
  readUint16BECharacteristic,
  writeUint16BECharacteristic,
  readStringCharacteristic,
  writeStringCharacteristic,
} from "./bleService";

// --------------------------------------------------
// FUNCTION CONTROL BITMASK
// --------------------------------------------------

export const SOURCE_FUNCTION_MASKS = {
  VIDEO: 1 << 0,
  BLUETOOTH: 1 << 1,
  WIFI: 1 << 2,
  BT_WL_AT_ALIGN: 1 << 3,
  HEATER: 1 << 4,
};

// --------------------------------------------------
// READ FUNCTION CONTROL
// --------------------------------------------------

export const readSourceFunctionControl = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_USER_DATA_UUID,
    SOURCE_FUNCTION_CONTROL_UUID,
  );

// --------------------------------------------------
// DECODE FUNCTION CONTROL BITMASK
// --------------------------------------------------

export const decodeSourceFunctionControl = (value) => {
  if (value == null) return null;

  return {
    video: (value & SOURCE_FUNCTION_MASKS.VIDEO) !== 0,

    bluetooth: (value & SOURCE_FUNCTION_MASKS.BLUETOOTH) !== 0,

    wifi: (value & SOURCE_FUNCTION_MASKS.WIFI) !== 0,

    btWlAtAlign: (value & SOURCE_FUNCTION_MASKS.BT_WL_AT_ALIGN) !== 0,

    heater: (value & SOURCE_FUNCTION_MASKS.HEATER) !== 0,
  };
};

// --------------------------------------------------
// READ PAIRING DEVICE NAME
// --------------------------------------------------

export const readSourcePairingDeviceName = async (device) =>
  readStringCharacteristic(
    device,
    SOURCE_USER_DATA_UUID,
    SOURCE_PAIRING_DEVICE_NAME_UUID,
  );

// --------------------------------------------------
// WRITE PAIRING DEVICE NAME
// --------------------------------------------------

export const writeSourcePairingDeviceName = async (device, value) =>
  writeStringCharacteristic(
    device,
    SOURCE_USER_DATA_UUID,
    SOURCE_PAIRING_DEVICE_NAME_UUID,
    value,
  );

// --------------------------------------------------
// UPDATE A SINGLE FUNCTION BIT
// --------------------------------------------------

export const updateSourceFunctionBit = (currentValue, mask, enabled) => {
  if (enabled) {
    return currentValue | mask;
  }

  return currentValue & ~mask;
};

// --------------------------------------------------
// WRITE FUNCTION CONTROL BITMASK
// --------------------------------------------------

export const writeSourceFunctionControl = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_USER_DATA_UUID,
    SOURCE_FUNCTION_CONTROL_UUID,
    value,
  );

// --------------------------------------------------
// READ-MODIFY-WRITE A SINGLE FUNCTION BIT
// --------------------------------------------------

export const setSourceFunction = async (device, mask, enabled) => {
  // 1. Read the current bitmask from the device.
  const currentValue = await readSourceFunctionControl(device);

  if (currentValue == null) return null;

  // 2. Modify only the requested bit.
  const newValue = updateSourceFunctionBit(currentValue, mask, enabled);

  // 3. Skip writing if the value has not changed.
  if (newValue === currentValue) {
    return {
      value: currentValue,
      verified: true,
    };
  }

  // 4. Write the updated bitmask.
  const success = await writeSourceFunctionControl(device, newValue);

  if (!success) return null;

  // 5. Read back the actual value.
  const confirmedValue = await readSourceFunctionControl(device);

  if (confirmedValue == null) return null;

  return {
    value: confirmedValue,
    verified: confirmedValue === newValue,
  };
};
