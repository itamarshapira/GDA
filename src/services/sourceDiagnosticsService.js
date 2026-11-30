// src/services/sourceDiagnosticsService.js

import {
  SOURCE_DIAGNOSTICS_UUID,
  SOURCE_INPUT_POWER_TEST_UUID,
  SOURCE_12V_TEST_POINT_UUID,
  SOURCE_5V_TEST_POINT_UUID,
  SOURCE_HIGH_VOLTAGE_TEST_POINT_UUID,
} from "./bleUuidLabels";

import {
  readUint16BECharacteristic,
} from "./bleService";

// --------------------------------------------------
// INPUT POWER TEST
// --------------------------------------------------

export const readInputPowerTest = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_DIAGNOSTICS_UUID,
    SOURCE_INPUT_POWER_TEST_UUID,
  );

// --------------------------------------------------
// 12V TEST POINT
// --------------------------------------------------

export const read12VTestPoint = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_DIAGNOSTICS_UUID,
    SOURCE_12V_TEST_POINT_UUID,
  );

// --------------------------------------------------
// 5V TEST POINT
// --------------------------------------------------

export const read5VTestPoint = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_DIAGNOSTICS_UUID,
    SOURCE_5V_TEST_POINT_UUID,
  );

// --------------------------------------------------
// HIGH VOLTAGE TEST POINT
// --------------------------------------------------

export const readHighVoltageTestPoint = async (device) =>
  readUint16BECharacteristic(
    device,
    SOURCE_DIAGNOSTICS_UUID,
    SOURCE_HIGH_VOLTAGE_TEST_POINT_UUID,
  );