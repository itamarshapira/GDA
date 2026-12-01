// SourceFunctionControl.jsx

import React, { useEffect, useState, useRef } from "react";

import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Switch,
  TextInput,
  TouchableOpacity,
} from "react-native";

import { MaterialCommunityIcons } from "@expo/vector-icons";

import {
  readSourceFunctionControl,
  decodeSourceFunctionControl,
  readSourcePairingDeviceName,
  setSourceFunction,
  SOURCE_FUNCTION_MASKS,
  writeSourcePairingDeviceName,
} from "../../../services/sourceUserDataService";

// --------------------------------------------------
// DEVELOPMENT CONFIGURATION
// --------------------------------------------------
// true  = Allow writing to the device.
// false = Read-only mode.
//
// Currently enabled for development testing.

const ALLOW_FUNCTION_WRITES = true;
const ALLOW_PAIRING_NAME_WRITE = true;

// --------------------------------------------------
// FUNCTION CONTROL FIELDS
// --------------------------------------------------

const FUNCTION_FIELDS = [
  {
    key: "video",
    label: "Video",
    icon: "video-outline",
    mask: SOURCE_FUNCTION_MASKS.VIDEO,
  },
  {
    key: "bluetooth",
    label: "Bluetooth",
    icon: "bluetooth",
    mask: SOURCE_FUNCTION_MASKS.BLUETOOTH,
  },
  {
    key: "wifi",
    label: "Wi-Fi",
    icon: "wifi",
    mask: SOURCE_FUNCTION_MASKS.WIFI,
  },
  {
    key: "btWlAtAlign",
    label: "BT/WL at Alignment",
    icon: "crosshairs",
    mask: SOURCE_FUNCTION_MASKS.BT_WL_AT_ALIGN,
  },
  {
    key: "heater",
    label: "Heater",
    icon: "fire",
    mask: SOURCE_FUNCTION_MASKS.HEATER,
  },
];

// --------------------------------------------------
// INDIVIDUAL FUNCTION ROW
// --------------------------------------------------

const FunctionRow = ({ label, icon, enabled, disabled, onToggle }) => {
  return (
    <View style={styles.row}>
      <MaterialCommunityIcons name={icon} size={22} color="#8ecbff" />

      <Text style={styles.label}>{label}</Text>

      {enabled == null ? (
        <Text style={styles.status}>Unknown</Text>
      ) : (
        <Switch
          value={enabled}
          disabled={disabled}
          onValueChange={onToggle}
          accessibilityLabel={label}
          trackColor={{
            false: "#344253",
            true: "#2f80ed",
          }}
          thumbColor="#ffffff"
        />
      )}
    </View>
  );
};

// --------------------------------------------------
// MAIN COMPONENT
// --------------------------------------------------

const SourceFunctionControl = ({ device }) => {
  // Confirmed values received from the device.
  const [functions, setFunctions] = useState(null);
  const [pairingDeviceName, setPairingDeviceName] = useState(null);

  // Editable pairing device name.
  const [pairingNameInput, setPairingNameInput] = useState("");

  // Operation states.
  const [loading, setLoading] = useState(true);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState(null);

  // Immediate lock against simultaneous write operations.
  const writeInProgressRef = useRef(false);

  // --------------------------------------------------
  // WRITE RESTRICTIONS
  // --------------------------------------------------

  // Common restrictions for all write operations.
  // Prevent writing without a device, during the initial
  // read, or while another write is in progress.
  const controlsDisabled = !device || loading || writing;

  // Function switches require a known function state.
  const togglesDisabled =
    controlsDisabled || !functions || !ALLOW_FUNCTION_WRITES;

  // Pairing name editing restrictions.
  const pairingInputDisabled = controlsDisabled || !ALLOW_PAIRING_NAME_WRITE;

  // Remove leading and trailing whitespace.
  const requestedName = pairingNameInput.trim();

  // Prevent saving an empty or unchanged name.
  const saveDisabled =
    pairingInputDisabled ||
    requestedName === "" ||
    requestedName === pairingDeviceName;

  // --------------------------------------------------
  // READ SOURCE USER DATA
  // --------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    const fetchUserData = async () => {
      setFunctions(null);
      setPairingDeviceName(null);
      setPairingNameInput("");
      setError(null);
      setLoading(true);

      if (!device) {
        setError("No BLE device connected");
        setLoading(false);
        return;
      }

      try {
        // Read the raw function control bitmask.
        const rawValue = await readSourceFunctionControl(device);

        if (cancelled) return;

        // Decode individual function states.
        const decodedFunctions = decodeSourceFunctionControl(rawValue);

        setFunctions(decodedFunctions);

        // Read the pairing device name.
        const pairingName = await readSourcePairingDeviceName(device);

        if (cancelled) return;

        setPairingDeviceName(pairingName);
        setPairingNameInput(pairingName ?? "");

        if (rawValue == null || pairingName == null) {
          setError("Some user data could not be read");
        }

        console.log("SourceFunctionControl.jsx: User Data:", {
          rawValue,
          functions: decodedFunctions,
          pairingDeviceName: pairingName,
        });
      } catch (err) {
        if (cancelled) return;

        console.log("SourceFunctionControl.jsx: Read error:", err.message);

        setError("Failed to read Source User Data");
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchUserData();

    return () => {
      cancelled = true;
    };
  }, [device]);

  // --------------------------------------------------
  // SHARED WRITE EXECUTION
  // --------------------------------------------------
  // Both function control and pairing name writes use
  // this mechanism to prevent simultaneous operations.

  const executeWrite = async (operation) => {
    if (writeInProgressRef.current) {
      return;
    }

    // Lock immediately.
    writeInProgressRef.current = true;

    // Disable UI controls.
    setWriting(true);
    setError(null);

    try {
      await operation();
    } finally {
      // Always release the lock.
      writeInProgressRef.current = false;
      setWriting(false);
    }
  };

  // --------------------------------------------------
  // HANDLE FUNCTION TOGGLE
  // --------------------------------------------------

  const handleFunctionToggle = async (mask, enabled) => {
    // Prevent disabling Bluetooth through the app.
    if (togglesDisabled || mask === SOURCE_FUNCTION_MASKS.BLUETOOTH) {
      return;
    }

    await executeWrite(async () => {
      try {
        console.log("SourceFunctionControl.jsx: Requested function change:", {
          mask,
          enabled,
        });

        // Read -> Modify -> Write -> Verify.
        const result = await setSourceFunction(device, mask, enabled);

        if (result == null) {
          setFunctions(null);
          setError("Failed to confirm function state");
          return;
        }

        // Update the switches using the device response.
        setFunctions(decodeSourceFunctionControl(result.value));

        console.log("SourceFunctionControl.jsx: Write result:", result);

        if (!result.verified) {
          setError("Device returned an unexpected value");
        }
      } catch (err) {
        setFunctions(null);
        setError("Function control error");

        console.log("Function control error:", err.message);
      }
    });
  };

  // --------------------------------------------------
  // SAVE PAIRING DEVICE NAME
  // --------------------------------------------------

  const handleSavePairingName = async () => {
    if (saveDisabled) return;

    await executeWrite(async () => {
      try {
        console.log(
          "SourceFunctionControl.jsx: Writing pairing name:",
          requestedName,
        );

        // Write the requested name.
        const success = await writeSourcePairingDeviceName(
          device,
          requestedName,
        );

        if (!success) {
          setPairingDeviceName(null);
          setError("Failed to write pairing device name");
          return;
        }

        // Read back the actual name from the device.
        const confirmedName = await readSourcePairingDeviceName(device);

        if (confirmedName == null) {
          setPairingDeviceName(null);
          setError("Failed to confirm pairing device name");
          return;
        }

        // Update the confirmed and editable values.
        setPairingDeviceName(confirmedName);
        setPairingNameInput(confirmedName);

        // Verify that the device returned the requested name.
        if (confirmedName !== requestedName) {
          setError("Device returned a different pairing name");
          return;
        }

        console.log(
          "SourceFunctionControl.jsx: Pairing name verified:",
          confirmedName,
        );
      } catch (err) {
        setPairingDeviceName(null);
        setError("Pairing device name write error");

        console.log("Pairing name write error:", err.message);
      }
    });
  };

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>Function Control</Text>

      {error && <Text style={styles.error}>{error}</Text>}

      {loading ? (
        <ActivityIndicator size="small" color="#8ecbff" />
      ) : (
        <>
          {/* Function control switches */}
          {FUNCTION_FIELDS.map((field) => (
            <FunctionRow
              key={field.key}
              label={field.label}
              icon={field.icon}
              enabled={functions?.[field.key]}
              disabled={togglesDisabled || field.key === "bluetooth"} // Disable Bluetooth toggle for safety, evrthing else is allowed to be toggled
              onToggle={(enabled) => handleFunctionToggle(field.mask, enabled)}
            />
          ))}

          <View style={styles.separator} />

          {/* Confirmed pairing device name */}
          <Text style={styles.pairingLabel}>Pairing Device Name</Text>

          <Text style={styles.pairingValue}>
            {pairingDeviceName ?? "Unavailable"}
          </Text>

          {/* Pairing device name editor */}
          <View style={styles.pairingInputRow}>
            <TextInput
              style={styles.pairingInput}
              value={pairingNameInput}
              onChangeText={setPairingNameInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Device name"
              placeholderTextColor="#8f9aaa"
              editable={!pairingInputDisabled}
            />

            <TouchableOpacity
              onPress={handleSavePairingName}
              disabled={saveDisabled}
              activeOpacity={0.75}
              style={[styles.saveButton, saveDisabled && styles.buttonDisabled]}
            >
              <Text style={styles.saveButtonText}>Save</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );
};

export default SourceFunctionControl;

// --------------------------------------------------
// STYLES
// --------------------------------------------------

const styles = StyleSheet.create({
  section: {
    backgroundColor: "rgba(13,27,47,0.72)",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(66,153,225,0.24)",
    paddingVertical: 14,
    paddingHorizontal: 14,
    marginBottom: 12,
  },

  sectionTitle: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 10,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 42,
  },

  label: {
    flex: 1,
    color: "rgba(255,255,255,0.78)",
    fontSize: 14,
    fontWeight: "700",
  },

  status: {
    color: "#8f9aaa",
    fontSize: 13,
    fontWeight: "700",
  },

  separator: {
    height: 1,
    backgroundColor: "rgba(66,153,225,0.24)",
    marginVertical: 12,
  },

  pairingLabel: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 13,
    marginBottom: 6,
  },

  pairingValue: {
    color: "#b2d9ff",
    fontSize: 16,
    fontWeight: "800",
  },

  error: {
    color: "#ff6b6b",
    textAlign: "center",
    marginBottom: 10,
  },

  pairingInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
  },

  pairingInput: {
    flex: 1,
    height: 40,
    backgroundColor: "rgba(7,17,31,0.95)",
    color: "#ffffff",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(66,153,225,0.24)",
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: "700",
  },

  saveButton: {
    height: 40,
    paddingHorizontal: 18,
    backgroundColor: "#2f80ed",
    borderRadius: 999,
    justifyContent: "center",
    alignItems: "center",
  },

  saveButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "800",
  },

  buttonDisabled: {
    opacity: 0.45,
  },
});
