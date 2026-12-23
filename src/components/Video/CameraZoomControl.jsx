import React from "react";
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

export default function CameraZoomControl({
  cameraFov,
  zoomBusy,
  zoomError,
  zoomAvailable,
  onZoomChange,
}) {
  return (
    <View style={styles.zoomSection}>
      <Text style={styles.zoomTitle}>Camera Zoom</Text>

      <View style={styles.zoomRow}>
        <TouchableOpacity
          style={[
            styles.zoomButton,
            cameraFov === 4 && styles.zoomButtonActive,
            (zoomBusy || !zoomAvailable) && styles.zoomButtonDisabled,
          ]}
          disabled={zoomBusy || !zoomAvailable}
          onPress={() => onZoomChange(4)}
        >
          <MaterialCommunityIcons
            name="magnify-plus-outline"
            size={26}
            color="#ffffff"
          />
          <Text style={styles.zoomButtonText}>ZOOM IN</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.zoomButton,
            cameraFov === 100 && styles.zoomButtonActive,
            (zoomBusy || !zoomAvailable) && styles.zoomButtonDisabled,
          ]}
          disabled={zoomBusy || !zoomAvailable}
          onPress={() => onZoomChange(100)}
        >
          <MaterialCommunityIcons
            name="magnify-minus-outline"
            size={26}
            color="#ffffff"
          />
          <Text style={styles.zoomButtonText}>ZOOM OUT</Text>
        </TouchableOpacity>
      </View>
      {zoomBusy && (
        <View style={styles.zoomProgress}>
          <ActivityIndicator size="small" color="#8ecbff" />
          <Text style={styles.zoomButtonText}>Applying camera zoom...</Text>
        </View>
      )}
      {zoomError && <Text style={styles.error}>Camera zoom failed: {zoomError}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    color: "#ff6b6b",
    marginBottom: 10,
    textAlign: "center",
    fontWeight: "700",
  },

  zoomSection: {
    backgroundColor: "rgba(13,27,47,0.72)",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(66,153,225,0.24)",
    padding: 14,
    marginBottom: 12,
  },

  zoomTitle: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 15,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: 12,
  },

  zoomRow: {
    flexDirection: "row",
    gap: 10,
  },

  zoomButton: {
    flex: 1,
    minHeight: 65,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: "rgba(66,153,225,0.25)",
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    gap: 5,
  },

  zoomProgress: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 10,
  },

  zoomButtonActive: {
    backgroundColor: "rgba(47,128,237,0.65)",
    borderColor: "#8ecbff",
  },

  zoomButtonDisabled: {
    opacity: 0.5,
  },

  zoomButtonText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
});
