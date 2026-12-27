import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
} from "react-native";

import {
  readFullScale,
  writeFullScale,
  readAlarmLevel,
  writeAlarmLevel,
  readWarnLevel,
  writeWarnLevel,
  readLowestLevel,
  writeLowestLevel,
  readResponseTime,
  writeResponseTime,
  readBlockDelay,
  writeBlockDelay,
  readGasType,
  GAS_TYPE_MAP,
  writeGasType,
} from "../../../services/deviceSettingsService";

import { Picker } from "@react-native-picker/picker";

// Keep the original sequential GATT read order, including Gas Type last.
const settingsReaders = [
  ["Full Scale", readFullScale],
  ["Alarm Level", readAlarmLevel],
  ["Warn Level", readWarnLevel],
  ["Lowest Level", readLowestLevel],
  ["Response Time", readResponseTime],
  ["Block Delay", readBlockDelay],
  ["Gas Type", readGasType],
];

async function fetchSettings(device, isCurrent) {
  const values = {};
  const missing = [];
  for (const [label, read] of settingsReaders) {
    if (!isCurrent()) return null;
    let value;
    try {
      value = await read(device);
    } catch {
      value = null;
    }
    values[label] = value;
    if (value == null) missing.push(label);
  }
  return { values, missing };
}

// Settings unmounts when changing tabs. Keep an outstanding operation tied
// to the connected device so reopening Settings cannot start a second write.
const pendingSaves = new WeakMap();

const DeviceSettings = ({ device, waitForGasReconfiguration }) => {
  // Values read from the detector, separate from editable drafts.
  const [fullScale, setFullScale] = useState(null);
  const [alarmLevel, setAlarmLevel] = useState(null);
  const [warnLevel, setWarnLevel] = useState(null);
  const [lowestLevel, setLowestLevel] = useState(null);
  const [responseTime, setResponseTime] = useState(null);
  const [blockDelay, setBlockDelay] = useState(null);
  const [error, setError] = useState(null);

  // * state for writing values to device
  const [fullScaleInput, setFullScaleInput] = useState("");
  const [alarmLevelInput, setAlarmLevelInput] = useState("");
  const [warnLevelInput, setWarnLevelInput] = useState("");
  const [lowestLevelInput, setLowestLevelInput] = useState("");
  const [responseTimeInput, setResponseTimeInput] = useState("");
  const [blockDelayInput, setBlockDelayInput] = useState("");

  //* Gas Type
  const [gasType, setGasType] = useState(null);
  const [gasTypeInput, setGasTypeInput] = useState(null);

  const sessionRef = useRef(null);
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(null);
  const [missing, setMissing] = useState([]);
  const [verification, setVerification] = useState(null);
  const busy = reading || saving !== null;
  const locked = busy || verification !== null;
  // No verified completion signal is wired yet. Never issue a gas write
  // without a way to distinguish detector readiness from GATT acceptance.
  const gasSupported = typeof waitForGasReconfiguration === "function";
  const canSaveGas = gasSupported && !locked && gasTypeInput !== gasType &&
    Number.isInteger(gasTypeInput) && GAS_TYPE_MAP[gasTypeInput] != null;

  // Publish a single read pass. A failed field must never retain an old draft.
  const applySettings = ({ values, missing }) => {
    const sync = (label, setValue, setInput) => {
      const value = values[label];
      setValue(value ?? null);
      setInput(value == null ? "" : String(value));
    };
    sync("Full Scale", setFullScale, setFullScaleInput);
    sync("Alarm Level", setAlarmLevel, setAlarmLevelInput);
    sync("Warn Level", setWarnLevel, setWarnLevelInput);
    sync("Lowest Level", setLowestLevel, setLowestLevelInput);
    sync("Response Time", setResponseTime, setResponseTimeInput);
    sync("Block Delay", setBlockDelay, setBlockDelayInput);
    const gas = values["Gas Type"] ?? null;
    setGasType(gas);
    setGasTypeInput(gas);
    setMissing(missing);
  };

  const refreshSettings = async (session, afterSave = false) => {
    if (!session || session.device !== device || session.refreshing) return;
    if (!device) {
      setError("No BLE device connected");
      return;
    }

    const isCurrent = () => sessionRef.current === session;
    session.refreshing = true;
    setError(null);
    if (!afterSave) setReading(true);
    try {
      const pending = pendingSaves.get(device);
      let requested = pending?.gas;
      if (pending) {
        const outcome = await pending.done;
        if (!isCurrent()) return;
        if (outcome === "unverified") {
          setVerification("unverified");
          setError("Detector reconfiguration could not be verified. Check the detector before reconnecting.");
          return;
        }
        if (outcome === "writeFailed") {
          pendingSaves.delete(device);
          setError("Gas Type write failed. Detector settings are unverified.");
          if (afterSave) return;
          // A reopened Settings screen still needs its initial read.
          requested = null;
        }
      }

      const result = await fetchSettings(device, isCurrent);
      if (!isCurrent()) return;
      applySettings(result);
      const actual = result.values["Gas Type"];
      if (requested != null && actual != null && actual !== requested) {
        setError(`Requested ${GAS_TYPE_MAP[requested]}. Detector returned ${GAS_TYPE_MAP[actual] ?? actual}.`);
      }
      const incomplete = requested != null && result.missing.length > 0;
      setVerification(incomplete ? "incomplete" : null);
      if (pending && !incomplete) pendingSaves.delete(device);
      setReading(false);
    } finally {
      session.refreshing = false;
    }
  };

  useEffect(() => {
    const session = { device };
    sessionRef.current = session;
    setReading(true);
    setSaving(null);
    setMissing([]);
    setVerification(null);
    refreshSettings(session);
    return () => { sessionRef.current = null; };
  }, [device]);

  const saveSetting = async (save) => {
    const session = sessionRef.current;
    if (!device || session?.device !== device || session.refreshing || locked || pendingSaves.has(device)) return;
    setSaving("setting");
    const pending = { done: save() };
    pendingSaves.set(device, pending);
    try {
      await pending.done;
    } finally {
      if (pendingSaves.get(device) === pending) pendingSaves.delete(device);
      if (sessionRef.current === session) setSaving(null);
    }
  };

  // * -------------------------- writing ---------------------------

  //* Write Full Scale (test function)
  const handleSaveFullScale = async () => {
    if (!device) return;

    // Convert input string → number
    const value = Number(fullScaleInput);

    // Basic validation
    if (!Number.isInteger(value) || value <= 0) {
      setError("Full Scale must be a positive number");
      return;
    }

    console.log("[DeviceSettings] 💾 Saving Full Scale:", value);

    const ok = await writeFullScale(device, value);

    if (!ok) {
      setError("Failed to write Full Scale");
      return;
    }

    // Re-read from device (source of truth)
    const updated = await readFullScale(device);
    if (updated !== null) {
      setFullScale(updated);
      setFullScaleInput(String(updated));
      setError(null);
    }
  };

  const handleSaveAlarmLevel = async () => {
    if (!device) return;

    const value = Number(alarmLevelInput);

    if (!Number.isInteger(value) || value <= 0) {
      setError("Alarm Level must be a positive number");
      return;
    }

    const ok = await writeAlarmLevel(device, value);
    if (!ok) {
      setError("Failed to write Alarm Level");
      return;
    }

    const updated = await readAlarmLevel(device);
    if (updated !== null) {
      setAlarmLevel(updated);
      setAlarmLevelInput(String(updated));
      setError(null);
    }
  };

  const handleSaveWarnLevel = async () => {
    if (!device) return;

    const value = Number(warnLevelInput);

    if (!Number.isInteger(value) || value <= 0) {
      setError("Warn Level must be a positive number");
      return;
    }

    const ok = await writeWarnLevel(device, value);
    if (!ok) {
      setError("Failed to write Warn Level");
      return;
    }

    const updated = await readWarnLevel(device);
    if (updated !== null) {
      setWarnLevel(updated);
      setWarnLevelInput(String(updated));
      setError(null);
    }
  };

  const handleSaveLowestLevel = async () => {
    if (!device) return;

    const value = Number(lowestLevelInput);

    if (!Number.isInteger(value) || value <= 0) {
      setError("Lowest Level must be a positive number");
      return;
    }

    const ok = await writeLowestLevel(device, value);
    if (!ok) {
      setError("Failed to write Lowest Level");
      return;
    }

    const updated = await readLowestLevel(device);
    if (updated !== null) {
      setLowestLevel(updated);
      setLowestLevelInput(String(updated));
      setError(null);
    }
  };

  const handleSaveResponseTime = async () => {
    if (!device) return;

    const value = Number(responseTimeInput);

    if (!Number.isInteger(value) || value <= 0) {
      setError("Response Time must be a positive number");
      return;
    }

    const ok = await writeResponseTime(device, value);
    if (!ok) {
      setError("Failed to write Response Time");
      return;
    }

    const updated = await readResponseTime(device);
    if (updated !== null) {
      setResponseTime(updated);
      setResponseTimeInput(String(updated));
      setError(null);
    }
  };

  const handleSaveBlockDelay = async () => {
    if (!device) return;

    const value = Number(blockDelayInput);

    if (!Number.isInteger(value) || value <= 0) {
      setError("Block Delay must be a positive number");
      return;
    }

    const ok = await writeBlockDelay(device, value);
    if (!ok) {
      setError("Failed to write Block Delay");
      return;
    }

    const updated = await readBlockDelay(device);
    if (updated !== null) {
      setBlockDelay(updated);
      setBlockDelayInput(String(updated));
      setError(null);
    }
  };

  const handleSaveGasType = async () => {
    const session = sessionRef.current;
    if (!device || session?.device !== device || session.refreshing || !canSaveGas || pendingSaves.has(device)) return;
    const gas = gasTypeInput;
    setSaving("gas");
    const applyGas = async () => {
      const written = await writeGasType(device, gas).catch(() => false);
      if (!written) return "writeFailed";

      try {
        const ready = await waitForGasReconfiguration(device, gas);
        return ready === true ? "ready" : "unverified";
      } catch {
        return "unverified";
      }
    };
    pendingSaves.set(device, { gas, done: applyGas() });
    try {
      await refreshSettings(session, true);
    } finally {
      if (sessionRef.current === session) setSaving(null);
    }
  };

  // * ------------------End Writing--------------------------------------------
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      keyboardVerticalOffset={80} // important for Tabs/header
    >
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.header}>Device Settings</Text>
        {error && <Text style={styles.error}>{error}</Text>}
        {missing.length > 0 && (
          <Text style={styles.error}>Failed to read {missing.join(", ")}.</Text>
        )}
        {reading && !error && <Text style={styles.text}>Reading Device Settings…</Text>}
        {saving === "gas" && (
          <View accessibilityLiveRegion="polite">
            <ActivityIndicator color="#8ecbff" />
            <Text style={styles.text}>Saving Gas Type and verifying settings…</Text>
          </View>
        )}
        {missing.length > 0 && verification !== "unverified" && (
          <TouchableOpacity
            disabled={busy}
            onPress={() => refreshSettings(sessionRef.current)}
            style={styles.saveButton}
          >
            <Text style={styles.saveButtonText}>Read settings again</Text>
          </TouchableOpacity>
        )}
        {!reading && fullScale !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Full Scale:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{fullScale}</Text>
            </View>

            {/* Input field for edit full scale */}
            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={fullScaleInput}
                onChangeText={setFullScaleInput}
                keyboardType="number-pad"
                //inputMode="numeric"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            {/* Save button */}
            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveFullScale)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && alarmLevel !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Alarm Level:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{alarmLevel}</Text>
            </View>

            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={alarmLevelInput}
                onChangeText={setAlarmLevelInput}
                keyboardType="number-pad"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveAlarmLevel)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && warnLevel !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Warn Level:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{warnLevel}</Text>
            </View>

            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={warnLevelInput}
                onChangeText={setWarnLevelInput}
                keyboardType="numeric"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveWarnLevel)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && lowestLevel !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Lowest Level:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{lowestLevel}</Text>
            </View>

            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={lowestLevelInput}
                onChangeText={setLowestLevelInput}
                keyboardType="numeric"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveLowestLevel)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && responseTime !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Res Time:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{responseTime}</Text>
            </View>

            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={responseTimeInput}
                onChangeText={setResponseTimeInput}
                keyboardType="numeric"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveResponseTime)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && blockDelay !== null && (
          <View style={styles.row}>
            <View style={styles.colLabel}>
              <Text style={styles.label}>Block Delay:</Text>
            </View>

            <View style={styles.colValue}>
              <Text style={styles.value}>{blockDelay}</Text>
            </View>

            <View style={styles.colInput}>
              <TextInput
                editable={!locked}
                value={blockDelayInput}
                onChangeText={setBlockDelayInput}
                keyboardType="numeric"
                placeholder="edit value"
                placeholderTextColor="rgba(255,255,255,0.45)"
                selectionColor="#8ecbff"
                style={styles.input}
              />
            </View>

            <View style={styles.colButton}>
              <TouchableOpacity
                disabled={locked}
                onPress={() => saveSetting(handleSaveBlockDelay)}
                style={[styles.saveButton, locked && styles.disabled]}
              >
                <Text style={styles.saveButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {!reading && gasType !== null && (
          <View style={styles.row}>
            <View style={styles.labelContainer}>
              <Text style={styles.label}>Gas Type</Text>
              <Text style={styles.label}>Last read</Text>
              <Text style={styles.value}>{GAS_TYPE_MAP[gasType] ?? `Unknown (${gasType})`}</Text>
            </View>

            <View style={styles.pickerWrapper}>
              <Picker
                enabled={!locked}
                selectedValue={gasTypeInput}
                onValueChange={setGasTypeInput}
                style={styles.picker}
              >
                {GAS_TYPE_MAP[gasType] == null && (
                  <Picker.Item label={`Unknown (${gasType})`} value={gasType} />
                )}
                {Object.keys(GAS_TYPE_MAP).map((key) => (
                  <Picker.Item
                    key={key}
                    label={GAS_TYPE_MAP[key]}
                    value={Number(key)}
                  />
                ))}
              </Picker>
            </View>
            <View style={styles.colButton}>
              <TouchableOpacity
                accessibilityLabel="Save Gas Type"
                disabled={!canSaveGas}
                onPress={handleSaveGasType}
                style={[styles.saveButton, !canSaveGas && styles.disabled]}
              >
                {saving === "gas" ? (
                  <ActivityIndicator color="#ffffff" size="small" />
                ) : (
                  <Text style={styles.saveButtonText}>Save</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
        {!reading && gasType != null && !gasSupported && gasTypeInput !== gasType && (
          <Text style={styles.text}>
            Gas Type was not saved. Detector readiness verification is unavailable.
          </Text>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

export default DeviceSettings;

const styles = StyleSheet.create({
  // Main scroll content.
  // Why:
  // - Matches the new FGD dashboard style.
  // - alignItems: "stretch" lets rows use full width cleanly.
  container: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "stretch",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 50,
    backgroundColor: "#07111f",
  },

  header: {
    color: "#ffffff",
    fontSize: 24,
    marginBottom: 16,
    fontWeight: "800",
    textAlign: "center",
  },

  text: {
    color: "rgba(255,255,255,0.70)",
    fontSize: 16,
    marginBottom: 8,
    textAlign: "center",
    fontWeight: "700",
  },

  error: {
    color: "#ff6b6b",
    marginBottom: 10,
    textAlign: "center",
    fontWeight: "700",
  },

  // Each setting row.
  // Why:
  // - Makes every setting look like a compact dashboard strip.
  // - Keeps label, current value, input, and save button in one line.
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
    paddingVertical: 9,
    paddingHorizontal: 10,

    backgroundColor: "rgba(13, 27, 47, 0.88)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(66, 153, 225, 0.26)",
  },

  // Label column.
  // Why:
  // - Fixed width keeps rows aligned.
  // - Slightly smaller font prevents long labels from breaking layout.
  colLabel: {
    width: 85,
    justifyContent: "center",
  },

  label: {
    color: "rgba(255,255,255,0.76)",
    fontSize: 14,
    fontWeight: "800",
  },

  // Current value column.
  // Why:
  // - Shows confirmed value from the device.
  colValue: {
    width: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  value: {
    color: "#b2d9ff",
    fontWeight: "900",
    fontSize: 16,
  },

  // Input column.
  colInput: {
    flex: 1,
    alignItems: "stretch",
  },

  // Editable input.
  // Why:
  // - Dark navy input matches the new style.
  // - Blue border shows it belongs to the FGD UI.
  input: {
    backgroundColor: "rgba(7, 17, 31, 0.95)",
    color: "#ffffff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(66, 153, 225, 0.24)",
    paddingVertical: 7,
    paddingHorizontal: 8,
    height: 38,
    textAlign: "center",
    fontSize: 14,
    fontWeight: "700",
  },

  // Button column.
  colButton: {
    width: 68,
    alignItems: "center",
  },

  // Save button.
  // Why:
  // - Uses FGD blue instead of old gray.
  // - Small pill style fits compact rows.
  saveButton: {
    height: 38,
    paddingHorizontal: 14,
    backgroundColor: "#2f80ed",
    borderRadius: 999,
    justifyContent: "center",
    alignItems: "center",
  },

  disabled: { opacity: 0.45 },

  saveButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "800",
  },

  // Gas type label container.
  // Why:
  // - Kept because Gas Type row uses a different JSX structure.
  labelContainer: {
    alignItems: "flex-start",
    width: 92,
  },

  // Picker wrapper.
  // Why:
  // - Makes the picker match the same dark/blue style.
  pickerWrapper: {
    flex: 1,
    backgroundColor: "rgba(7, 17, 31, 0.95)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(66, 153, 225, 0.24)",
    height: 42,
    justifyContent: "center",
  },

  picker: {
    color: "#ffffff",
    height: 80,
  },
});
