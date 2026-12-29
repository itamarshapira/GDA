import React from "react";
import { ActivityIndicator, StyleSheet, Switch, Text, TouchableOpacity, View } from "react-native";
import { MaterialCommunityIcons } from "@expo/vector-icons";

export default function CameraZoomControl({
  alignmentActive,
  controlPendingRef,
  cameraFov,
  zoomBusy,
  zoomError,
  zoomAvailable,
  onZoomChange,
  orientation,
  orientationBusy,
  orientationDirty,
  orientationError,
  onFlipChange,
  onSaveOrientation,
}) {
  const disabled = alignmentActive || zoomBusy || !zoomAvailable;
  const saveDisabled = disabled || !orientationDirty;
  // Reject the action before the dashboard can allocate a request ID or timer.
  // The ref also covers a mode press in this same render.
  const canChangeCamera = () => !disabled && !controlPendingRef?.current;
  return (
    <>
      {alignmentActive && (
        <Text style={styles.alignmentNotice}>
          Camera controls are unavailable during alignment.
        </Text>
      )}
      <View style={styles.zoomSection}>
        <Text style={styles.zoomTitle}>Camera Zoom</Text>

        <View style={styles.zoomRow}>
          <TouchableOpacity
            style={[
              styles.zoomButton,
              cameraFov === 4 && styles.zoomButtonActive,
              disabled && styles.zoomButtonDisabled,
            ]}
            disabled={disabled}
            onPress={() => { if (canChangeCamera()) onZoomChange(4); }}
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
              disabled && styles.zoomButtonDisabled,
            ]}
            disabled={disabled}
            onPress={() => { if (canChangeCamera()) onZoomChange(100); }}
          >
            <MaterialCommunityIcons
              name="magnify-minus-outline"
              size={26}
              color="#ffffff"
            />
            <Text style={styles.zoomButtonText}>ZOOM OUT</Text>
          </TouchableOpacity>
        </View>
        {zoomBusy && !orientationBusy && (
          <View style={styles.zoomProgress}>
            <ActivityIndicator size="small" color="#8ecbff" />
            <Text style={styles.zoomButtonText}>Applying camera zoom...</Text>
          </View>
        )}
        {zoomError && <Text style={styles.error}>Camera zoom failed: {zoomError}</Text>}
      </View>

      <View style={styles.zoomSection}>
        <Text style={styles.zoomTitle}>Camera Orientation</Text>
        {orientation ? (
          <>
            {["Horizontal Flip", "Vertical Flip"].map((label, index) => (
              <View key={label} style={[styles.flipRow, alignmentActive && styles.zoomButtonDisabled]}>
                <MaterialCommunityIcons
                  name={index === 0 ? "flip-horizontal" : "flip-vertical"}
                  size={19}
                  color="#8ecbff"
                />
                <Text style={[styles.zoomButtonText, styles.flipLabel]}>{label}</Text>
                <Switch
                  accessibilityLabel={label}
                  value={orientation[index]}
                  disabled={disabled}
                  trackColor={{ false: "#455569", true: "#2f80ed" }}
                  onValueChange={value => { if (canChangeCamera()) onFlipChange(index, value); }}
                />
              </View>
            ))}
            <View style={styles.flipRow}>
              <View style={styles.progress}>
                {orientationBusy && (
                  <>
                    <ActivityIndicator size="small" color="#8ecbff" />
                    <Text style={[styles.zoomButtonText, styles.flipLabel]}>Applying camera orientation...</Text>
                  </>
                )}
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Save camera orientation"
                style={[styles.save, saveDisabled && styles.zoomButtonDisabled]}
                disabled={saveDisabled}
                onPress={() => { if (orientationDirty && canChangeCamera()) onSaveOrientation(); }}
              >
                <Text style={styles.zoomButtonText}>Save</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <Text style={styles.unavailable}>Orientation unavailable</Text>
        )}
        {orientationError && <Text style={styles.error}>{orientationError}</Text>}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  alignmentNotice: {
    color: "#aab9ca",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 10,
  },
  flipRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 },
  flipLabel: { flex: 1 },
  progress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6 },
  save: {
    backgroundColor: "#2f80ed",
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  unavailable: { textAlign: "center", fontSize: 13, color: "#aab9ca" },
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
