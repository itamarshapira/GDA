// src/components/SourceTabs/SourceAlertNotification/SourceAlertNotification.jsx

import React, { useEffect, useRef, useState } from "react";
import {
  ScrollView,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
} from "react-native";

import {
  readAlertStatus,
  startSourceAlertStatusNotify,
} from "../../../services/alertNotificationService";

const SOURCE_STATUS_NAMES = {
  0x0001: "Power Up",
  0x0002: "Alignment Mode",
  0x0010: "HW Fault",
  0x0020: "Power Fault",
  0x0040: "Param Fault",
  0x0080: "High Voltage Fault",
  0x0100: "BLE Module Fault",
  0x0200: "WiFi Module Fault",
  0x0400: "RPi Module Fault",
};

export function sourceStatusLabel(word) {
  if (word === 0) return "Normal Operation Mode";
  const names = [];
  for (let bit = 0; bit < 16; bit++) {
    const mask = 1 << bit;
    if (word & mask) names.push(SOURCE_STATUS_NAMES[mask] ?? `Unknown bit ${bit}`);
  }
  return names.join(", ");
}

const SourceAlertNotification = ({ device, alertStatus: statusWord, setAlertStatus }) => {
  const [error, setError] = useState(null);
  const [showDiagnostics, setShowDiagnostics] = useState(true);
  const [notifyOn, setNotifyOn] = useState(false);
  const notifySubRef = useRef(null);
  const readVersion = useRef(0);

  const fetchAlertStatus = async () => {
    if (!device) return;
    const version = ++readVersion.current;
    const value = await readAlertStatus(device);
    // A newer notification, refresh, or disconnect supersedes this read.
    if (version !== readVersion.current) return;
    setAlertStatus(value);
    setError(value === null ? "Failed to read Source alert status" : null);
  };

  const startLive = () => {
    if (!device || notifySubRef.current) return;
    const live = {};
    notifySubRef.current = live;
    live.subscription = startSourceAlertStatusNotify(device, (word) => {
      if (notifySubRef.current !== live) return;
      readVersion.current++;
      setAlertStatus(word);
      setError(null);
    }, (message) => {
      if (notifySubRef.current !== live) return;
      readVersion.current++;
      setAlertStatus(null);
      setError(message);
      stopLive();
    });
    if (notifySubRef.current === live) setNotifyOn(true);
    else live.subscription?.remove();
  };

  const stopLive = () => {
    const live = notifySubRef.current;
    notifySubRef.current = null;
    live?.subscription?.remove();
    setNotifyOn(false);
  };

  useEffect(() => {
    setAlertStatus(null);
    setError(device ? null : "No BLE device connected");
    fetchAlertStatus();
    startLive();
    return () => {
      readVersion.current++;
      stopLive();
    };
  }, [device]);

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator
    >
      <Text style={styles.header}>Source Alert Notification</Text>

      {error && <Text style={styles.error}>{error}</Text>}

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.button, notifyOn && styles.buttonLive]}
          onPress={notifyOn ? stopLive : startLive}
        >
          <Text style={styles.buttonText}>
            {notifyOn ? "Stop Live" : "Start Live"}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.button} onPress={fetchAlertStatus}>
          <Text style={styles.buttonText}>Refresh</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.button}
          onPress={() => setShowDiagnostics((previous) => !previous)}
        >
          <Text style={styles.buttonText}>
            {showDiagnostics ? "Hide Diagnostic" : "Show Diagnostic"}
          </Text>
        </TouchableOpacity>
      </View>

      {statusWord === null ? (
        !error && <Text style={styles.text}>Reading Source alert status…</Text>
      ) : (
        <>
          <Text style={styles.text}>
            Raw status word:{" "}
            <Text style={styles.mono}>
              0x
              {statusWord.toString(16).padStart(4, "0").toUpperCase()}
            </Text>
          </Text>

          <Text style={styles.text}>
            Decimal value: <Text style={styles.mono}>{statusWord}</Text>
          </Text>

          {statusWord === 0 && (
            <Text style={[styles.text, styles.ok]}>
              {sourceStatusLabel(statusWord)}
            </Text>
          )}

          {showDiagnostics && (
            <View style={styles.list}>
              {Array.from({ length: 16 }, (_, bitIndex) => {
                const mask = 1 << bitIndex;
                const isOn = (statusWord & mask) !== 0;

                return (
                  <Text
                    key={bitIndex}
                    style={[styles.item, isOn ? styles.on : styles.off]}
                  >
                    Bit {bitIndex}: {SOURCE_STATUS_NAMES[mask] ?? "Unknown"} — {isOn ? "ON" : "OFF"}
                  </Text>
                );
              })}
            </View>
          )}
        </>
      )}
    </ScrollView>
  );
};

export default SourceAlertNotification;

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 30,
    backgroundColor: "#07111f",
  },

  header: {
    color: "#ffffff",
    fontSize: 24,
    fontWeight: "800",
    marginBottom: 16,
    textAlign: "center",
  },

  error: {
    color: "tomato",
    marginBottom: 8,
    textAlign: "center",
  },

  text: {
    color: "#cccccc",
    fontSize: 16,
    marginVertical: 6,
    textAlign: "center",
  },

  ok: {
    color: "#20aa29ff",
    fontWeight: "bold",
  },

  mono: {
    fontFamily: "monospace",
    color: "#b2b2f4ff",
  },

  actions: {
    flexDirection: "row",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 16,
  },

  button: {
    backgroundColor: "#0d1b2f",
    borderWidth: 1,
    borderColor: "rgba(66, 153, 225, 0.35)",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
  },

  buttonLive: {
    backgroundColor: "#2f80ed",
    borderColor: "#2f80ed",
  },

  buttonText: {
    color: "#ffffff",
    fontSize: 14,
  },

  list: {
    marginTop: 10,
  },

  item: {
    fontSize: 14,
    marginVertical: 2,
    paddingBottom: 4,
  },

  on: {
    color: "#ff6b6b",
  },

  off: {
    color: "#777777",
  },
});
