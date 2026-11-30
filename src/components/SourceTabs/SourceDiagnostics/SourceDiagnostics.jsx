
// src/components/SourceTabs/SourceDiagnostics/SourceDiagnostics.jsx

import React, { useEffect, useState } from "react";

import {
  ScrollView,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from "react-native";

import {
  readInputPowerTest,
  read12VTestPoint,
  read5VTestPoint,
  readHighVoltageTestPoint,
} from "../../../services/sourceDiagnosticsService";

import { MaterialCommunityIcons } from "@expo/vector-icons";

// --------------------------------------------------
// DIAGNOSTIC MEASUREMENTS
// --------------------------------------------------

const DIAGNOSTIC_FIELDS = [
  {
    key: "inputPower",
    label: "Input Power Test",
    read: readInputPowerTest,
  },
  {
    key: "voltage12V",
    label: "12V Test Point",
    read: read12VTestPoint,
  },
  {
    key: "voltage5V",
    label: "5V Test Point",
    read: read5VTestPoint,
  },
  {
    key: "highVoltage",
    label: "High Voltage Test Point",
    read: readHighVoltageTestPoint,
  },
];

// --------------------------------------------------
// READ-ONLY DIAGNOSTIC ROW
// --------------------------------------------------

const DiagnosticRow = ({ label, value, loading }) => {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>

      {loading ? (
        <ActivityIndicator size="small" color="#b2d9ff" />
      ) : (
        <Text
          style={[
            styles.value,
            value == null && styles.unavailable,
          ]}
        >
          {value == null ? "Unavailable" : value}
        </Text>
      )}
    </View>
  );
};

// --------------------------------------------------
// SOURCE DIAGNOSTICS COMPONENT
// --------------------------------------------------

const SourceDiagnostics = ({ device }) => {
  const [values, setValues] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Changing this state triggers a new BLE read.
  const [refreshKey, setRefreshKey] = useState(0);

  // --------------------------------------------------
  // READ ALL DIAGNOSTIC VALUES
  // --------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    const fetchDiagnostics = async () => {
      setValues({});
      setError(null);

      if (!device) {
        setError("No BLE device connected");
        setLoading(false);
        return;
      }

      setLoading(true);

      console.log(
        "SourceDiagnostics.jsx: Reading all diagnostics",
      );

      const results = {};

      // Read sequentially to avoid simultaneous BLE requests.
      for (const field of DIAGNOSTIC_FIELDS) {
        if (cancelled) return;

        try {
          results[field.key] = await field.read(device);

          console.log(
            `SourceDiagnostics.jsx: ${field.label}:`,
            results[field.key],
          );
        } catch (readError) {
          results[field.key] = null;

          console.log(
            `SourceDiagnostics.jsx: ${field.label} read failed:`,
            readError.message,
          );
        }

        if (cancelled) return;
      }

      setValues(results);

      if (Object.values(results).some((value) => value == null)) {
        setError("One or more measurements could not be read");
      }

      setLoading(false);

      console.log(
        "SourceDiagnostics.jsx: All diagnostics read:",
        results,
      );
    };

    fetchDiagnostics();

    return () => {
      cancelled = true;
    };
  }, [device, refreshKey]);

  // --------------------------------------------------
  // MANUAL REFRESH
  // --------------------------------------------------

  const handleRefresh = () => {
    if (!device || loading) return;

    setLoading(true);
    setRefreshKey((previous) => previous + 1);
  };

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.header}>Source Diagnostics</Text>

      <Text style={styles.subtitle}>
        Electrical measurements
      </Text>

      {error && <Text style={styles.error}>{error}</Text>}

      {DIAGNOSTIC_FIELDS.map((field) => (
        <DiagnosticRow
          key={field.key}
          label={field.label}
          value={values[field.key]}
          loading={loading}
        />
      ))}

        <TouchableOpacity
            onPress={handleRefresh}
            disabled={loading || !device}
            activeOpacity={0.65}
            accessibilityRole="button"
            accessibilityLabel="Refresh diagnostics"
            style={[
                styles.refreshIconButton,
                (loading || !device) && styles.buttonDisabled,
            ]}
            >
            {loading ? (
                <ActivityIndicator size="small" color="#8ecbff" />
            ) : (
                <MaterialCommunityIcons
                name="refresh"
                size={24}
                color="#8ecbff"
                />
            )}
    </TouchableOpacity>

      <Text style={styles.footer}>
        Read-only · Raw values
      </Text>
    </ScrollView>
  );
};

export default SourceDiagnostics;

// --------------------------------------------------
// STYLES
// --------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: "flex-start",
    alignItems: "stretch",
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 120,
    backgroundColor: "#07111f",
  },

 header: {
  color: "#ffffff",
  fontSize: 24,
  fontWeight: "800",
  textAlign: "center",
  marginBottom: 8,
},

refreshIconButton: {
  alignSelf: "flex-start",
  width: 48,
  height: 48,
  justifyContent: "center",
  alignItems: "center",
  marginTop: 4,
},

  subtitle: {
    color: "rgba(255,255,255,0.55)",
    fontSize: 14,
    textAlign: "center",
    marginBottom: 20,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 10,
    paddingVertical: 16,
    paddingHorizontal: 14,
    backgroundColor: "rgba(13,27,47,0.88)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(66,153,225,0.26)",
  },

  label: {
    flex: 1,
    color: "rgba(255,255,255,0.76)",
    fontSize: 14,
    fontWeight: "800",
  },

  value: {
    color: "#b2d9ff",
    fontSize: 18,
    fontWeight: "900",
  },

  unavailable: {
    color: "#ff6b6b",
    fontSize: 13,
  },

  error: {
    color: "#ff6b6b",
    marginBottom: 12,
    textAlign: "center",
    fontWeight: "700",
  },

  refreshButton: {
    height: 44,
    marginTop: 14,
    backgroundColor: "#2f80ed",
    borderRadius: 999,
    justifyContent: "center",
    alignItems: "center",
  },

  refreshButtonText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },

  buttonDisabled: {
    opacity: 0.45,
  },

  footer: {
    color: "rgba(255,255,255,0.40)",
    textAlign: "center",
    fontSize: 12,
    marginTop: 14,
  },
});
