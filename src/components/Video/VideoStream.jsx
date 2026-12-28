/*
  VideoStream.jsx
  App opens VideoStream
→ WebView loads the authentication warm-up URL for /live.html
→ onLoadEnd switches to the normal /live.html URL
→ the camera page manages the stream
Page load events do not confirm authentication, fresh frames, or the applied FoV.
*/

import React, { useEffect, useState, useRef } from "react";
import {
  View,
  StyleSheet,
  Text,
  Dimensions,
  TouchableOpacity,
  Alert,
  Platform,
} from "react-native";
import AndroidOpenSettings from "react-native-android-open-settings";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { WebView } from "react-native-webview";
import { LinearGradient } from "expo-linear-gradient";

// First URL: used only to "warm up" authentication.
// Warning: username/password in URL can appear in logs, so this is for testing/workaround.
const AUTH_WARMUP_URL = "http://fgcam:admin@10.42.0.1/live.html";

// Second URL: the real page we want to show after auth is accepted.
const VIDEO_URL = "http://10.42.0.1/live.html";

const VideoStream = ({
  wifiStatus = { status: "unknown", reason: "checking" },
  zoomRequest = null,
  onZoomResult,
}) => {
  const [currentUrl, setCurrentUrl] = useState(AUTH_WARMUP_URL); // WebView first loads the auth warm-up URL.
  const [videoKey, setVideoKey] = useState(0); // Key to force WebView reload when URL changes.

  // Reference to the existing camera WebView.
  const webViewRef = useRef(null);
  const readGeneration = useRef(0);

  //* Read the current camera FoV without changing any settings.
  const readCameraFov = () => {
    const generation = ++readGeneration.current;
    webViewRef.current?.injectJavaScript(`
    (async () => {
      try {
        const response = await fetch("/config.cgi");

        if (!response.ok) {
          throw new Error("GET failed: " + response.status);
        }

        const config = await response.json();

        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: "camera-fov-read",
            generation: ${generation},
            success: true,
            video: config.Media.Video
          })
        );

      } catch (error) {
        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: "camera-fov-read",
            generation: ${generation},
            success: false,
            error: error.message
          })
        );
      }
    })();

    true;
  `);
  };

  // Run inside the authenticated camera page so both requests share its session.
  useEffect(() => {
    if (!zoomRequest) return;
    const { id, fov, deadline, flipEdits } = zoomRequest;
    const webView = webViewRef.current;
    readGeneration.current++;
    webView?.injectJavaScript(`
      (async () => {
        const id = ${id};
        const fov = ${fov};
        const edits = ${JSON.stringify(flipEdits ?? null)};
        const controller = new AbortController();
        const { signal } = controller;
        let interval;
        const cancel = () => {
          clearInterval(interval);
          controller.abort();
          delete window.sourceZoom;
        };
        window.sourceZoom = { id, cancel };
        const send = (type, details = {}) => {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type, id, ...details }));
        };
        const finish = (details) => {
          if (signal.aborted) return;
          send("zoom-result", details);
          cancel();
        };

        try {
          const response = await fetch("/config.cgi", { signal, cache: "no-store" });
          if (!response.ok) throw new Error("Configuration GET failed: " + response.status);
          const video = (await response.json()).Media.Video;
          if (signal.aborted) return;
          if (Date.now() >= ${deadline}) throw new Error(edits ? "Orientation timed out" : "Zoom timed out");
          let requested;
          if (edits) {
            // Null means untouched. Merge against the fresh GET, including an
            // externally changed axis and the exact type of the current FOV.
            if (!Array.isArray(video.Flips) || video.Flips.length !== 2 ||
                !video.Flips.every(value => typeof value === "boolean") || video.FOV == null) {
              throw new Error("Invalid camera orientation configuration");
            }
            requested = video.Flips.map((value, index) => edits[index] ?? value);
          }
          const matches = candidate => edits
            ? Array.isArray(candidate?.Flips) && candidate.Flips.length === 2 &&
              requested.every((value, index) => candidate.Flips[index] === value)
            : Number(candidate.FOV) === fov;
          if (matches(video)) {
            finish({ alreadyConfigured: true, flips: video.Flips, fov: video.FOV });
            return;
          }

          const player = document.getElementById("player");
          const frames = () => {
            const count = player?.getVideoPlaybackQuality?.().totalVideoFrames;
            if (!Number.isFinite(count)) throw new Error("Video frame counter unavailable");
            return count;
          };
          let previous = frames();
          let paused = false;
          let advancing = 0;
          let confirmed = false;
          const checkRecovery = () => {
            if (confirmed && advancing >= 2) finish({ recovered: true });
          };

          // Sample across the POST so a pause before the HTTP reply is visible.
          interval = setInterval(() => {
            try {
              const current = frames();
              if (current < previous) throw new Error("Video frame counter reset");
              if (current === previous) paused = true;
              advancing = (edits ? confirmed : paused) && current > previous ? advancing + 1 : 0;
              previous = current;
              checkRecovery();
            } catch (error) {
              finish({ error: error.message });
            }
          }, 500);

          const result = await fetch("/config.cgi", {
            method: "POST",
            signal,
            headers: { "Content-Type": "text/plain;charset=UTF-8" },
            body: JSON.stringify({ Media: { Video: edits
              ? { ...video, Flips: requested }
              : { ...video, FOV: String(fov) } } })
          });
          if (!result.ok) throw new Error("Configuration POST failed: " + result.status);
          const updated = await result.json();
          if (signal.aborted) return;
          if (!matches(updated.Media.Video)) {
            throw new Error(edits ? "Returned Flips do not match request" : "Returned FOV does not match request");
          }
          confirmed = true;
          send("zoom-confirmed", { flips: updated.Media.Video.Flips, fov: updated.Media.Video.FOV });
          // Flips may stream continuously. Count only advances AFTER confirmation.
          // Zoom still requires the observed pause and retains its sample history.
          if (edits) previous = frames();
          checkRecovery();
        } catch (error) {
          finish({ error: error.message });
        }
      })();
      true;
    `);
    return () => {
      webView?.injectJavaScript(`
        if (window.sourceZoom?.id === ${id}) window.sourceZoom.cancel();
        true;
      `);
    };
  }, [zoomRequest]);

  // The dashboard owns SSID reads/listeners, not the WebView or this header.
  // A green icon means verified SSID equality only, never video/authentication health.
  const wifiMatched = wifiStatus.status === "matched";
  const wifiDisconnected = wifiStatus.status === "disconnected";
  const wifiLabel = wifiMatched
    ? "Device Wi-Fi SSID matches"
    : wifiDisconnected
      ? "Device Wi-Fi not connected. Open Wi-Fi settings"
      : "Device Wi-Fi status unknown. Show details";

  const handleWifiPress = () => {
    if (wifiDisconnected && Platform.OS === "android") {
      AndroidOpenSettings.wifiSettings(); // Same explicit workflow as Device Info.
      return;
    }
    if (wifiMatched) {
      Alert.alert(
        "Device Wi-Fi",
        "The phone's Wi-Fi SSID matches this device. This does not confirm that the camera stream is working.",
      );
      return;
    }

    // Unknown is intentional: Android can redact SSIDs even while Wi-Fi works.
    // Only a user's explicit Settings button opens settings; no permission or
    // Location activation prompts are launched by render, polling, or this icon.
    let message =
      "The phone's Wi-Fi network could not be verified yet. Keep Wi-Fi and Location enabled and allow precise location for GDA.";
    let openSettings = null;
    if (wifiStatus.reason === "location-disabled") {
      message =
        "Android Location is off. Enable it to let GDA read the phone's Wi-Fi SSID. No GPS coordinates are collected.";
      openSettings = AndroidOpenSettings.locationSourceSettings;
    } else if (
      ["precise-location-not-granted", "permission-blocked"].includes(
        wifiStatus.reason,
      )
    ) {
      message =
        "Allow precise location for GDA in Android app settings so Android can reveal the phone's Wi-Fi SSID.";
      openSettings = AndroidOpenSettings.appDetailsSettings;
    } else if (wifiStatus.reason === "device-ssid-unavailable") {
      message =
        "The connected device's expected Wi-Fi SSID is not available from BLE yet. If it remains unavailable, reconnect the device.";
    } else if (wifiStatus.reason === "checking") {
      message =
        "Checking the phone's Wi-Fi network. The icon stays gray until a reliable comparison is available.";
    }
    Alert.alert(
      "Wi-Fi status unknown",
      message,
      openSettings && Platform.OS === "android"
        ? [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: openSettings },
          ]
        : [{ text: "OK" }],
    );
  };

  const refreshVideo = () => {
    readGeneration.current++;
    // This function can be called to refresh the video stream, re-triggering the auth warm-up process.
    console.log("[VideoStream] Refreshing video with auth warm-up");
    setCurrentUrl(AUTH_WARMUP_URL);
    setVideoKey((prev) => prev + 1);
  };
  // Remember the last confirmed Wi-Fi status.
  // "unknown" is ignored because it can occur during normal checks.
  const lastKnownWifiStatusRef = useRef(null);

  useEffect(() => {
    const status = wifiStatus.status;

    // Ignore temporary unknown states.
    if (status !== "matched" && status !== "disconnected") {
      return;
    }

    const previousStatus = lastKnownWifiStatusRef.current;
    lastKnownWifiStatusRef.current = status;

    // Refresh only when Wi-Fi becomes matched,
    // not on every periodic Wi-Fi check.
    if (status === "matched" && previousStatus !== "matched") {
      console.log("[VideoStream] Device Wi-Fi connected - auto refresh");
      refreshVideo();
    }
  }, [wifiStatus.status]);

  const [videoError, setVideoError] = useState(false); // State to track video errors

  useEffect(() => {
    console.log("🧩 [VideoStream] mounted");

    // Auto-refresh one time after the component opens.
    // Why: this imitates the user pressing the refresh button once.
    const autoRefreshTimer = setTimeout(() => {
      console.log("[VideoStream] Auto refresh once after mount");

      // Start again from the auth warm-up URL.
      readGeneration.current++;
      setCurrentUrl(AUTH_WARMUP_URL);

      // Force WebView to fully remount.
      setVideoKey((prev) => prev + 1);
    }, 1000);

    return () => {
      clearTimeout(autoRefreshTimer);
      readGeneration.current++;
      console.log("🧹 [VideoStream] unmounted");
    };
  }, []);

  return (
    <View style={styles.container}>
      {/* Camera card
        Why:
        - Groups the LIVE badge, refresh button, and video into one clean panel.
        - This makes the video look like part of a dashboard instead of a raw WebView.
    */}
      <LinearGradient
        colors={[
          "rgba(47, 128, 237, 0.22)", // top/left: soft FGD blue glow
          "rgba(13, 27, 47, 1)", // middle: main dark navy card
          "rgba(7, 17, 31, 1)", // bottom/right: darker edge
        ]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.cameraCard}
      >
        {/* Top row above the video */}
        <View style={styles.cameraHeader}>
          {/* Left side: camera status indicators */}
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {/* LIVE indicator */}
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>

            {/* Wi-Fi status — preserves existing connection logic */}
            <TouchableOpacity
              style={styles.wifiButton}
              onPress={handleWifiPress}
              activeOpacity={0.5}
              accessibilityRole="button"
              accessibilityLabel={wifiLabel}
            >
              <MaterialCommunityIcons
                name={wifiDisconnected ? "wifi-off" : "wifi"}
                size={26}
                color={
                  wifiMatched
                    ? "#0ee50be2"
                    : wifiDisconnected
                      ? "#ffffff"
                      : "#8293a8"
                }
              />
            </TouchableOpacity>
          </View>

          {/* Right side: camera refresh action */}
          <TouchableOpacity
            style={styles.refreshBtn}
            onPress={refreshVideo}
            activeOpacity={0.5}
          >
            <MaterialCommunityIcons name="refresh" size={24} color="#ffffff" />
          </TouchableOpacity>
        </View>

        {/* Video window */}
        <View style={styles.videoFrame}>
          <WebView
            ref={webViewRef}
            key={videoKey}
            source={{ uri: currentUrl }}
            style={styles.webview}
            originWhitelist={["*"]}
            mixedContentMode="always"
            javaScriptEnabled={true}
            domStorageEnabled={true}
            // The key/phase and timestamp distinguish a requested refresh from
            // an actual page navigation. Neither event confirms the camera FoV.
            onLoadStart={() => {
              console.log("VideoStream.jsx: Page load started:", {
                videoKey,
                phase:
                  currentUrl === AUTH_WARMUP_URL ? "auth warm-up" : "video",
                timestamp: new Date().toISOString(),
              });
            }}
            // Read the actual FoV after the camera page loads.
            onLoad={(event) => {
              if (
                onZoomResult &&
                wifiMatched &&
                !zoomRequest &&
                event.nativeEvent.url === VIDEO_URL
              ) {
                readCameraFov();
              }
            }}
            onLoadEnd={() => {
              console.log(
                "VideoStream.jsx: Page load ended (FoV unverified):",
                {
                  videoKey,
                  phase:
                    currentUrl === AUTH_WARMUP_URL ? "auth warm-up" : "video",
                  timestamp: new Date().toISOString(),
                },
              );

              if (currentUrl === AUTH_WARMUP_URL) {
                console.log(
                  "VideoStream.jsx: Warm-up navigation ended, switching to normal URL",
                );
                setCurrentUrl(VIDEO_URL);
              }
            }}
            // Receive the camera configuration from the WebView.
            onMessage={(event) => {
              const result = JSON.parse(event.nativeEvent.data);
              // Discard a page-load read superseded by a zoom or a newer read.
              if (result.type === "camera-fov-read" && result.generation !== readGeneration.current) {
                return;
              }

              // Return the camera response to the connected dashboard.
              onZoomResult?.(result);
            }}
            onHttpError={(event) => {
              console.log(
                "[WebView] HTTP error:",
                event.nativeEvent.statusCode,
              );
            }}
            onError={(event) => {
              console.log("[WebView] Error:", event.nativeEvent);
            }}
          />
        </View>
      </LinearGradient>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    backgroundColor: "#07111f",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
  },

  // Outer video panel.
  // Why:
  // - Creates the professional card shape from the screenshot.
  // - overflow hidden keeps inner content inside rounded corners.
  cameraCard: {
    flex: 1,
    backgroundColor: "#0d1b2f",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(66, 153, 225, 0.28)",
    padding: 5,
    overflow: "hidden",
  },

  // Header row inside the camera card.
  // Why:
  // - Places LIVE on the left and Wi-Fi/refresh on the right.
  cameraHeader: {
    height: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  // Full existing header height, no visible background and no hitSlop that
  // could overlap the separate refresh button's touch target.
  wifiButton: {
    width: 44,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  // Small LIVE label.
  // Why:
  // - Gives the camera a real monitoring/dashboard feeling.
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.07)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 10,
  },

  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#00d46a",
    marginRight: 8,
  },

  liveText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "800",
  },

  // Rounded video area.
  // Why:
  // - The WebView itself does not always clip nicely,
  //   so we wrap it and apply overflow hidden here.
  videoFrame: {
    flex: 1,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#000000",
  },

  webview: {
    flex: 1,
    backgroundColor: "#000000",
  },

  // Refresh button in the card header.
  // Why:
  // - Cleaner than floating above the video.
  refreshBtn: {
    width: 32,
    height: 32,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    // marginRight: 8,
  },
});

export default VideoStream;

// import { View, StyleSheet, Text, Dimensions } from "react-native";
// import { WebView } from "react-native-webview";

// const HEALTH_URL = "http://192.168.4.1/video_feed";

// const VideoStream = () => {
//   useEffect(() => {
//     console.log("🧩 [VideoStream] Component mounted");
//     console.log("🌐 [VideoStream] Target URL:", HEALTH_URL);

//     return () => {
//       console.log("🧹 [VideoStream] Component unmounted");
//     };
//   }, []);

//   return (
//     <View style={styles.container}>
//       <Text style={styles.title}>Live Video</Text>

//       <WebView
//         source={{ uri: HEALTH_URL }}
//         style={styles.webview}
//         originWhitelist={["*"]}
//         mixedContentMode="always"
//         /* ---------- LOAD LIFECYCLE ---------- */
//         onLoadStart={() => {
//           console.log("⏳ [WebView] onLoadStart");
//         }}
//         onLoad={() => {
//           console.log("✅ [WebView] onLoad (content loaded)");
//         }}
//         onLoadEnd={() => {
//           console.log("🏁 [WebView] onLoadEnd");
//         }}
//         /* ---------- ERROR HANDLING ---------- */
//         onError={(event) => {
//           console.log("❌ [WebView] onError");
//           console.log("   message:", event.nativeEvent.description);
//           console.log("   code:", event.nativeEvent.code);
//         }}
//         onHttpError={(event) => {
//           console.log("🚨 [WebView] onHttpError");
//           console.log("   statusCode:", event.nativeEvent.statusCode);
//           console.log("   description:", event.nativeEvent.description);
//         }}
//         /* ---------- NAVIGATION ---------- */
//         onNavigationStateChange={(navState) => {
//           console.log("🧭 [WebView] Navigation change:");
//           console.log("   url:", navState.url);
//           console.log("   loading:", navState.loading);
//           console.log("   canGoBack:", navState.canGoBack);
//         }}
//       />

//       <Text style={styles.debugText}>
//         🔍 Logs enabled – check Metro console
//       </Text>
//     </View>
//   );
// };

// const styles = StyleSheet.create({
//   container: { flex: 1 },

//   title: {
//     color: "white",
//     textAlign: "center",
//     padding: 2,
//     fontSize: 17,
//     width: Dimensions.get("window").width,
//     height: 40,
//   },
//   webview: { flex: 1 },
//   debugText: {
//     position: "absolute",
//     bottom: 6,
//     alignSelf: "center",
//     color: "#888",
//     fontSize: 16,
//   },
// });

// export default VideoStream;
