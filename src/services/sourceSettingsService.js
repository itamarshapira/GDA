
// src/services/sourceSettingsService.js

import {
  SOURCE_SETTINGS_UUID,
  SOURCE_PULSE_PERIOD_UUID,
  SOURCE_PULSE_WIDTH_UUID,
  SOURCE_CHARGER_FREQUENCY_UUID,
  SOURCE_CHARGER_DUTY_CYCLE_UUID,
  SOURCE_HIGH_VOLTAGE_UUID,
} from "./bleUuidLabels";

import {
  readUint16BECharacteristic,
  writeUint16BECharacteristic,
} from "./bleService";

// --------------------------------------------------
// PULSE PERIOD — UUID ...8901
// --------------------------------------------------

export const readPulsePeriod = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_PULSE_PERIOD_UUID,
  );

export const writePulsePeriod = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_PULSE_PERIOD_UUID,
    value,
  );

// --------------------------------------------------
// PULSE WIDTH — UUID ...8902
// --------------------------------------------------

export const readPulseWidth = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_PULSE_WIDTH_UUID,
  );

export const writePulseWidth = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_PULSE_WIDTH_UUID,
    value,
  );

// --------------------------------------------------
// CHARGER FREQUENCY — UUID ...8903
// --------------------------------------------------

export const readChargerFrequency = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_CHARGER_FREQUENCY_UUID,
  );

export const writeChargerFrequency = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_CHARGER_FREQUENCY_UUID,
    value,
  );

// --------------------------------------------------
// CHARGER DUTY CYCLE — UUID ...8904
// --------------------------------------------------

export const readChargerDutyCycle = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_CHARGER_DUTY_CYCLE_UUID,
  );

export const writeChargerDutyCycle = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_CHARGER_DUTY_CYCLE_UUID,
    value,
  );

// --------------------------------------------------
// HIGH VOLTAGE SETTING — UUID ...8905
// --------------------------------------------------

export const readHighVoltage = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_HIGH_VOLTAGE_UUID,
  );

export const writeHighVoltage = async (device, value) =>
  writeUint16BECharacteristic(
    device,
    SOURCE_SETTINGS_UUID,
    SOURCE_HIGH_VOLTAGE_UUID,
    value,
  );
