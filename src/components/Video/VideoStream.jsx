/*
  VideoStream.jsx
  App opens VideoStream
→ WebView loads the authentication warm-up URL for /live.html
→ onLoadEnd switches to the selected camera page
→ the camera page manages the stream
Page load events do not confirm authentication, fresh frames, or the applied FoV.
*/

import React, { useEffect, useLayoutEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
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
// Normal camera authentication.
const USER_AUTH_WARMUP_URL = "http://fgcam:admin@10.42.0.1/live.html";

// Admin camera authentication — development only.
const ADMIN_AUTH_WARMUP_URL = "http://admin:admin@10.42.0.1/admin/live.html";

// Second URL: the real page we want to show after auth is accepted.
const CAMERA_ORIGIN = "http://10.42.0.1";
const VIDEO_URL = CAMERA_ORIGIN + "/live.html";
const ADMIN_URL = CAMERA_ORIGIN + "/admin/live.html";

const VideoStream = ({
  cameraMode,
  wifiStatus = { status: "unknown", reason: "checking" },
  zoomRequest = null,
  onZoomResult,
}) => {
  const admin = cameraMode?.admin === true;
  const targetUrl = admin ? ADMIN_URL : VIDEO_URL;
  // Select authentication credentials according to camera mode.
  const AUTH_WARMUP_URL = admin ? ADMIN_AUTH_WARMUP_URL : USER_AUTH_WARMUP_URL;
  const previousAdmin = useRef(admin);
  const currentKey = useRef(0);
  const [adminVerified, setAdminVerified] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const adminActive = admin && adminVerified;
  const verification = useRef(0);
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
    setLoadFailed(false);
    setAdminVerified(false);
    if (admin) cameraMode.onLoading();
    // This function can be called to refresh the video stream, re-triggering the auth warm-up process.
    console.log("[VideoStream] Refreshing video with auth warm-up");
    setCurrentUrl(AUTH_WARMUP_URL);
    setVideoKey(++currentKey.current);
  };
  useLayoutEffect(() => {
    if (previousAdmin.current !== admin) {
      previousAdmin.current = admin;
      refreshVideo();
    }
  }, [admin]);

  const failAdmin = (reason) => {
    if (!admin || videoKey !== currentKey.current) return;
    if (__DEV__) console.log(`[AdminMode] Admin verification failed: ${reason}. Falling back to Normal Mode`);
    // HTTP errors can be followed by a load event for the same error document.
    currentKey.current++;
    setAdminVerified(false);
    cameraMode.onExit();
    Alert.alert(
      "Admin camera unavailable",
      "Could not verify the admin page. Returning to the normal camera.",
    );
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

  // The one-time startup timer can fire after a mode change.
  const refreshRef = useRef(refreshVideo);
  useLayoutEffect(() => {
    refreshRef.current = refreshVideo;
  });

  useEffect(() => {
    console.log("🧩 [VideoStream] mounted");

    // Auto-refresh one time after the component opens.
    // Why: this imitates the user pressing the refresh button once.
    const autoRefreshTimer = setTimeout(() => {
      console.log("[VideoStream] Auto refresh once after mount");

      refreshRef.current();
    }, 1000);

    return () => {
      clearTimeout(autoRefreshTimer);
      currentKey.current++;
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
        style={adminActive ? [styles.cameraCard, styles.adminCard] : styles.cameraCard}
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
            {adminActive && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Exit Admin Mode"
                style={styles.adminBadge}
                onPress={cameraMode.onExit}
                accessibilityState={{ disabled: !!zoomRequest }}
                disabled={!!zoomRequest}
              >
                <Text style={styles.adminText}>ADMIN</Text>
              </TouchableOpacity>
            )}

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
              if (videoKey !== currentKey.current) return;
              verification.current++;
              setLoadFailed(false);
              if (__DEV__) {
                const phase = currentUrl === AUTH_WARMUP_URL ? "Authentication warm-up" : "Camera page";
                console.log(`[AdminMode] ${phase}: ${admin ? "Admin" : "Normal"} Mode`);
              }
              if (admin) {
                setAdminVerified(false);
                cameraMode.onLoading();
              }
              console.log("VideoStream.jsx: Page load started:", {
                videoKey,
                phase:
                  currentUrl === AUTH_WARMUP_URL ? "auth warm-up" : "video",
                timestamp: new Date().toISOString(),
              });
            }}
            // Read the actual FoV after the camera page loads.
            onLoad={(event) => {
              if (videoKey !== currentKey.current) return;
              if (admin) {
                // Both phases now load the protected page. Android can coalesce
                // the clean navigation, so verify the actual document in either phase.
                const url = event.nativeEvent.url;
                if (url !== ADMIN_URL && url !== ADMIN_AUTH_WARMUP_URL) {
                  return failAdmin("unexpected navigation");
                }
                const check = ++verification.current;
                webViewRef.current?.injectJavaScript(`
                  (() => {
                    const page = new URL(location.href);
                    page.username = "";
                    page.password = "";
                    const status = performance.getEntriesByType?.("navigation")?.[0]?.responseStatus;
                    const ok = page.href === ${JSON.stringify(ADMIN_URL)} &&
                      (!status || (status >= 200 && status < 300)) &&
                      !!document.getElementById("player");
                    window.ReactNativeWebView.postMessage(JSON.stringify({
                      type: "admin-page", key: ${videoKey}, check: ${check}, ok
                    }));
                  })();
                  true;
                `);
                return;
              }
              if (currentUrl === VIDEO_URL || event.nativeEvent.url === VIDEO_URL ||
                  event.nativeEvent.url === USER_AUTH_WARMUP_URL) {
                if (__DEV__ && cameraMode?.switching) console.log("[AdminMode] Normal Mode active");
                cameraMode?.onReady();
              }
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
              if (videoKey !== currentKey.current) return;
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
                  "VideoStream.jsx: Warm-up navigation ended, switching to camera page",
                );
                setCurrentUrl(targetUrl);
              }
            }}
            // Receive the camera configuration from the WebView.
            onMessage={(event) => {
              if (videoKey !== currentKey.current) return;
              let result;
              try {
                result = JSON.parse(event.nativeEvent.data);
              } catch {
                return;
              }
              if (!result?.type) return;
              if (result.type === "admin-page") {
                // Android's WebMessageListener reports sourceOrigin, while the
                // legacy bridge reports the full URL. Path is checked in-page above.
                const source = event.nativeEvent.url;
                const fromCamera = source === CAMERA_ORIGIN || source === CAMERA_ORIGIN + "/" ||
                  source === ADMIN_URL || source === ADMIN_AUTH_WARMUP_URL;
                if (!admin || result.key !== videoKey || result.check !== verification.current || !fromCamera) {
                  if (__DEV__) console.log("[AdminMode] Verification ignored: stale request or unexpected source");
                  return;
                }
                verification.current++;
                if (result.ok !== true) return failAdmin("protected document or player check failed");
                if (__DEV__) console.log("[AdminMode] Admin page verification passed. Admin Mode active");
                setAdminVerified(true);
                cameraMode.onReady();
                if (onZoomResult && wifiMatched && !zoomRequest)
                  readCameraFov();
                return;
              }
              // Discard a page-load read superseded by a zoom or a newer read.
              if (
                result.type === "camera-fov-read" &&
                result.generation !== readGeneration.current
              ) {
                return;
              }

              // Return the camera response to the connected dashboard.
              onZoomResult?.(result);
            }}
            onHttpError={(event) => {
              if (videoKey !== currentKey.current) return;
              if (admin) {
                const status = Number(event.nativeEvent.statusCode);
                const reason = status === 401 || status === 403
                  ? "authentication or authorization failed"
                  : "camera HTTP error";
                return failAdmin(`${reason} (${status})`);
              }
              console.log(
                "[WebView] HTTP error:",
                event.nativeEvent.statusCode,
              );
            }}
            onError={(event) => {
              if (videoKey !== currentKey.current) return;
              // A transport failure may be temporary. Recheck the selected page
              // on manual refresh or Wi-Fi recovery before showing ADMIN again.
              verification.current++;
              setLoadFailed(true);
              if (__DEV__) console.log("[AdminMode] Camera load failed. Waiting for refresh");
              if (admin) setAdminVerified(false);
              console.log("[WebView] Error code:", event.nativeEvent.code);
            }}
          />
          {cameraMode?.switching && !loadFailed && !adminActive && (
            <View pointerEvents="none" style={styles.modeProgress} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color="#ffc04a" />
              <Text style={styles.modeText}>
                {admin ? "Switching to Admin Mode..." : "Switching to Normal Mode..."}
              </Text>
            </View>
          )}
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
  adminCard: { borderColor: "rgba(255, 183, 54, 0.8)" },
  modeProgress: {
    position: "absolute", top: 10, alignSelf: "center",
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "rgba(7,17,31,0.92)", borderRadius: 14,
    paddingHorizontal: 12, paddingVertical: 6,
  },
  modeText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  adminBadge: {
    marginLeft: 6,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 9,
    backgroundColor: "#ffb632",
    borderWidth: 1,
    borderColor: "rgba(245,158,11,0.45)",
  },
  adminText: { color: "#201504", fontSize: 12, fontWeight: "900", letterSpacing: 0.5 },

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
