// src/components/SourceTabs/SourceTabs.js

import React, { useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { LinearGradient } from "expo-linear-gradient";

import VideoStream from "../Video/VideoStream"; // Same video stream component used by Detector Tabs
import SourceDeviceInfo from "./SourceDeviceInfo/SourceDeviceInfo"; // New component for Source device information
import GenericAccess from "../Tabs/GenericAccess/GenericAccess"; // Same generic access component used by Detector Tabs
import SourceEnvironmental from "./SourceEnvironmental/SourceEnvironmental"; // New component for Source environmental sensing
import SourceAlertNotification, { sourceStatusLabel } from "./SourceAlertNotification/SourceAlertNotification";
import { StatusBanner } from "../AlertBanner/AlertBanner";
import SourceMediaControl from "./SourceMediaControl/SourceMediaControl"; // New component for Source media control
import SourceSettings from "./SourceSettings/SourceSettings";
import SourceDiagnostics from "./SourceDiagnostics/SourceDiagnostics"; // New component for Source diagnostics
import HorizontalTabBar from "../HorizontalTabBar/HorizontalTabBar";
import { readSourceDeviceInformation } from "../../services/sourceDeviceInfoService";
import useDeviceInformation from "../../hooks/useDeviceInformation";
import useWifiSsidDiagnostics from "../../hooks/useWifiSsidDiagnostics";

const ZOOM_TIMEOUT_MS = 15000;
const ZOOM_TIMEOUT_MESSAGE = "Timed out waiting for camera configuration and video recovery.";

const SourceTabs = ({ device }) => {
  // Same session ownership as Detector: one existing BLE read, one Wi-Fi
  // monitor, shared by Source Info and Camera Header regardless of selected tab.
  const deviceInformation = useDeviceInformation(
    device,
    readSourceDeviceInformation,
    "Failed to read Source information",
  );
  const wifiStatus = useWifiSsidDiagnostics(
    device,
    deviceInformation.info?.ssid,
  );
  // Device Information is currently the first and only Source tab.
  const [selectedTab, setSelectedTab] = useState("deviceInfo");
  const [alertStatus, setAlertStatus] = useState(null);

  //* ZOOM START:
  // Current camera FoV confirmed by the Raspberry Pi.
  // null means the actual camera state is not known yet.
  const [cameraFov, setCameraFov] = useState(null);

  const [zoomRequest, setZoomRequest] = useState(null);
  const [zoomError, setZoomError] = useState(null);
  const activeZoom = useRef(null);
  const nextZoomId = useRef(0);
  const zoomBusy = zoomRequest !== null;
  const zoomAvailable = wifiStatus.status === "matched";

  const finishZoom = (id, result) => {
    const active = activeZoom.current;
    if (!active || active.id !== id) return;
    const elapsed = Date.now() - active.startedAt;
    const error = Date.now() >= active.deadline
      ? ZOOM_TIMEOUT_MESSAGE
      : result.error;
    clearTimeout(active.timer);
    activeZoom.current = null;
    setZoomRequest(null);
    if (error) {
      setCameraFov(null);
      setZoomError(error);
      console.warn(`[Source zoom] FOV ${active.fov} failed after ${elapsed} ms: ${error}`);
    } else {
      setCameraFov(active.fov);
      const status = result.alreadyConfigured ? "already configured" : "video recovered";
      console.log(`[Source zoom] FOV ${active.fov} ${status} (${elapsed} ms total)`);
    }
  };

  const handleZoomChange = (fov) => {
    // Lock immediately, including two taps before React renders disabled buttons.
    if (activeZoom.current || !zoomAvailable) return;
    const startedAt = Date.now();
    const request = { id: ++nextZoomId.current, fov, deadline: startedAt + ZOOM_TIMEOUT_MS };
    const timer = setTimeout(
      () => finishZoom(request.id, { error: ZOOM_TIMEOUT_MESSAGE }),
      ZOOM_TIMEOUT_MS,
    );
    activeZoom.current = { ...request, startedAt, timer };
    setZoomError(null);
    setZoomRequest(request);
    console.log(`[Source zoom] Requested FOV ${fov}`);
  };

  useEffect(() => () => {
    clearTimeout(activeZoom.current?.timer);
    activeZoom.current = null;
  }, []);

  const handleZoomResult = (result) => {
    if (result.type === "camera-fov-read") {
      if (!activeZoom.current) {
        setCameraFov(result.success && result.video?.FOV != null ? Number(result.video.FOV) : null);
      }
      return;
    }
    const active = activeZoom.current;
    if (!active || result.id !== active.id) return;
    if (result.type === "zoom-confirmed") {
      console.log(`[Source zoom] Configuration confirmed for FOV ${active.fov}`);
    } else if (result.type === "zoom-result" && (result.error || result.recovered || result.alreadyConfigured)) {
      finishZoom(active.id, result);
    }
  };

  const selectTab = (id) => {
    // These tabs unmount the camera page and its recovery monitor.
    if (activeZoom.current && (id === "settings" || id === "diagnostics")) {
      finishZoom(activeZoom.current.id, { error: "Camera view closed during zoom." });
    }
    setSelectedTab(id);
  };

  //* ZOOM END

  useEffect(() => {
    console.log(
      "SourceTabs.js: Source page opened for BLE device:",
      device?.name,
    );
  }, [device]);

  /*
   * Creates a tab button using the exact same active/inactive
   * design used by the Detector Tabs component.
   */
  const TabButton = (id, label) => {
    const isActive = selectedTab === id;

    return (
      <TouchableOpacity
        key={id}
        onPress={() => selectTab(id)}
        activeOpacity={0.75}
      >
        {isActive ? ( // Active tab uses LinearGradient.
          <LinearGradient
            colors={[
              "rgba(120, 200, 255, 0.95)",
              "rgba(47, 128, 237, 0.95)",
              "rgba(53, 93, 163, 0.95)",
            ]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.activeGradient}
          >
            <Text style={[styles.menuItem, styles.activeText]}>{label}</Text>
          </LinearGradient>
        ) : (
          <Text style={styles.menuItem}>{label}</Text>
        )}
      </TouchableOpacity>
    );
  };

  return (
    // Main container for the Source Tabs component
    <View style={styles.container}>
      {/* Top half — same VideoStream component used by Detector Tabs. */}
      {/* Hide video on Settings so Settings receives the full screen height  and the diagnostics */}
      {selectedTab !== "settings" && selectedTab !== "diagnostics" && (
        <View style={styles.videoContainer}>
          <VideoStream
            device={device}
            wifiStatus={wifiStatus}
            zoomRequest={zoomRequest}
            onZoomResult={handleZoomResult}
          />
        </View>
      )}

      <View style={styles.alertWrapper}>
        {alertStatus !== null && alertStatus !== 0 && (
          <StatusBanner label={sourceStatusLabel(alertStatus)} />
        )}
      </View>

      {/* Bottom half — same structure as Detector Tabs. */}
      <View style={styles.bottomContainer}>
        {/* Use the same measured scroll indicators as the Detector dashboard. */}
        <HorizontalTabBar contentContainerStyle={styles.tabMenu}>
          {TabButton("deviceInfo", "Source Info")}
          {TabButton("mediaControl", "Source Control")}
          {TabButton("settings", "Settings")}
          {TabButton("diagnostics", "Diagnostics")}
          {TabButton("environmental", "Env Sensing")}
          {TabButton("alert", "Alerts")}
          {TabButton("genericAccess", "Generic Access")}
        </HorizontalTabBar>

        {/* Selected tab content. */}
        <View style={styles.screenArea}>
          {selectedTab === "deviceInfo" && (
            <SourceDeviceInfo {...deviceInformation} />
          )}

          {/*
              SourceMediaControl stays mounted so accelerometer
              notifications continue while visiting another tab.
            */}
          <View
            style={{
              flex: 1,
              display: selectedTab === "mediaControl" ? "flex" : "none",
            }}
          >
            <SourceMediaControl
              device={device}
              cameraFov={cameraFov} // the current camera FoV confirmed by the Raspberry Pi
              zoomBusy={zoomBusy} // whether a zoom operation is currently in progress
              zoomError={zoomError}
              zoomAvailable={zoomAvailable} // whether the device is connected to Wi-Fi
              onZoomChange={handleZoomChange} // the function that will run when the user presses the zoom buttons
            />
          </View>

          {selectedTab === "settings" && <SourceSettings device={device} />}

          {selectedTab === "diagnostics" && (
            <SourceDiagnostics device={device} />
          )}

          {selectedTab === "genericAccess" && <GenericAccess device={device} />}
          {/*
              SourceEnvironmental always stays mounted.

              Why:
              - Switching to another tab only hides the component.
              - The BLE temperature notification can continue running.
              - It unmounts only when SourceTabs itself closes, such as disconnecting.
            */}
          <View
            style={{
              flex: 1,
              display: selectedTab === "environmental" ? "flex" : "none",
            }}
          >
            <SourceEnvironmental device={device} />
          </View>

          {/*
                SourceAlertNotification always stays mounted.

                This allows the live BLE alert subscription to continue
                even when the user opens another Source tab.
              */}
          <View
            style={{
              flex: 1,
              display: selectedTab === "alert" ? "flex" : "none",
            }}
          >
            <SourceAlertNotification
              device={device}
              alertStatus={alertStatus}
              setAlertStatus={setAlertStatus}
            />
          </View>
        </View>
      </View>
    </View>
  );
};

export default SourceTabs;

const styles = StyleSheet.create({
  // Styles for the SourceTabs component, copied from Tabs.jsx for consistency
  // Copied from Tabs.jsx.
  container: {
    flex: 1,
    backgroundColor: "#000000ff",
  },

  // Copied from Tabs.jsx.
  videoContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#000000ff",
  },

  // Copied from Tabs.jsx.
  bottomContainer: {
    flex: 1,
    backgroundColor: "#07111f",
  },

  // Copied from Tabs.jsx.
  tabMenu: {
    height: 50,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,

    backgroundColor: "#07111f",

    borderTopWidth: 1,
    borderTopColor: "rgba(66, 153, 225, 0.10)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(66, 153, 225, 0.22)",
  },

  // Copied from Tabs.jsx.
  menuItem: {
    color: "rgba(255,255,255,0.68)",
    fontSize: 14,
    fontWeight: "600",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },

  // Copied from Tabs.jsx.
  activeGradient: {
    borderRadius: 999,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.25)",
  },

  // Copied from Tabs.jsx.
  activeText: {
    color: "#ffffff",
    fontWeight: "800",
  },

  /*
   * Important:
   * Detector Tabs uses flex: 18 here.
   * The previous Source version used flex: 1, which could make
   * DeviceInfo look slightly different or more compressed.
   */
  screenArea: {
    flex: 18,
    backgroundColor: "#07111f",
  },

  // Same visual separator used by Detector Tabs.
  alertWrapper: {
    backgroundColor: "#07111f",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(66, 153, 225, 0.25)",
  },
});
