import { useEffect, useLayoutEffect, useRef, useState } from "react";

const ZOOM_TIMEOUT_MS = 15000;
const ZOOM_TIMEOUT_MESSAGE = "Timed out waiting for camera configuration and video recovery.";
const NO_EDITS = [null, null];

function validFlips(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(axis => typeof axis === "boolean");
}

// Keep the request alive when the controls unmount but the camera stays open.
export default function useCameraZoom(wifiStatus, deviceLabel, session, cameraToggleRef) {
  // Current camera FoV confirmed by the Raspberry Pi.
  // null means the actual camera state is not known yet.
  const [cameraFov, setCameraFov] = useState(null);
  const [flips, setFlips] = useState(null);
  const [flipEdits, setFlipEdits] = useState(NO_EDITS);
  const [orientationError, setOrientationError] = useState(null);
  const orientationDirty = flips != null &&
    flipEdits.some((edit, index) => edit != null && edit !== flips[index]);

  const [zoomRequest, setZoomRequest] = useState(null);
  const [zoomError, setZoomError] = useState(null);
  const activeZoom = useRef(null);
  const nextZoomId = useRef(0);
  const zoomBusy = zoomRequest !== null;
  // The dashboard owns the selection even while Settings hides the camera.
  // Each switch gets a distinct token so old page events cannot release its lock.
  const [selection, setSelection] = useState(null);
  const mode = selection?.session === session ? selection : null;
  const modeRef = useRef(null);
  const [loadingMode, setLoadingMode] = useState(false);
  const zoomAvailable = wifiStatus.status === "matched" && !loadingMode;

  const switchMode = (admin) => {
    if (__DEV__) console.log(`[AdminMode] Requested ${admin ? "Admin" : "Normal"} Mode`);
    if (activeZoom.current || modeRef.current !== mode) {
      if (__DEV__) console.log(activeZoom.current
        ? "[AdminMode] Transition ignored: camera configuration pending"
        : "[AdminMode] Transition ignored: stale mode request");
      return;
    }
    if (__DEV__ && !admin) console.log("[AdminMode] Exiting Admin Mode");
    const next = { session, admin };
    modeRef.current = next;
    setLoadingMode(true);
    setSelection(next);
  };

  useLayoutEffect(() => {
    modeRef.current = null;
    setSelection(null);
    setLoadingMode(false);
  }, [session]);

  useLayoutEffect(() => {
    if (!cameraToggleRef) return;
    cameraToggleRef.current = () => switchMode(!mode?.admin);
    return () => { cameraToggleRef.current = null; };
  });

  // Both controls use the existing WebView request slot, timer and ID sequence.
  const finishRequest = (id, result) => {
    const active = activeZoom.current;
    if (!active || active.id !== id) return;
    const elapsed = Date.now() - active.startedAt;
    const error = Date.now() >= active.deadline
      ? ZOOM_TIMEOUT_MESSAGE
      : result.error;
    clearTimeout(active.timer);
    activeZoom.current = null;
    setZoomRequest(null);
    if (active.flipEdits) {
      if (error) {
        const reason = error === ZOOM_TIMEOUT_MESSAGE ? "Video recovery timed out." : error;
        setOrientationError(active.confirmed
          ? "Orientation saved. Video recovery unverified. " + reason
          : "Orientation not confirmed. " + error);
      }
      return;
    }
    if (error) {
      setCameraFov(null);
      setZoomError(error);
      console.warn(`[${deviceLabel} zoom] FOV ${active.fov} failed after ${elapsed} ms: ${error}`);
    } else {
      setCameraFov(active.fov);
      const status = result.alreadyConfigured ? "already configured" : "video recovered";
      console.log(`[${deviceLabel} zoom] FOV ${active.fov} ${status} (${elapsed} ms total)`);
    }
  };

  const startRequest = (change) => {
    // Lock immediately, including two taps before React renders disabled buttons.
    if (activeZoom.current || !zoomAvailable || modeRef.current !== mode) return;
    const startedAt = Date.now();
    const request = { id: ++nextZoomId.current, ...change, deadline: startedAt + ZOOM_TIMEOUT_MS };
    const timer = setTimeout(
      () => finishRequest(request.id, { error: ZOOM_TIMEOUT_MESSAGE }),
      ZOOM_TIMEOUT_MS,
    );
    activeZoom.current = { ...request, startedAt, timer };
    if (change.flipEdits) setOrientationError(null);
    else setZoomError(null);
    setZoomRequest(request);
    if (!change.flipEdits) console.log(`[${deviceLabel} zoom] Requested FOV ${change.fov}`);
  };

  useEffect(() => {
    // Detector also resets if its device changes without a dashboard unmount.
    // Keep request IDs increasing so a late result cannot finish a new request.
    if (session) {
      setZoomRequest(null);
      setCameraFov(null);
      setZoomError(null);
      setFlips(null);
      setFlipEdits(NO_EDITS);
      setOrientationError(null);
    }
    return () => {
      clearTimeout(activeZoom.current?.timer);
      activeZoom.current = null;
    };
  }, [session]);

  // Keep only unsaved differences when another read or zoom updates the baseline.
  const syncFlips = (actual, saved = false) => {
    const valid = validFlips(actual);
    setFlips(valid ? actual : null);
    setFlipEdits(previous => saved || !valid ? NO_EDITS :
      previous.map((value, index) => value === actual[index] ? null : value));
  };

  const handleZoomResult = (result) => {
    if (result.type === "camera-fov-read") {
      if (!activeZoom.current) {
        setCameraFov(result.success && result.video?.FOV != null ? Number(result.video.FOV) : null);
        const actual = result.success && result.video?.Flips;
        syncFlips(actual);
      }
      return;
    }
    const active = activeZoom.current;
    if (!active || result.id !== active.id) return;
    if (active.flipEdits && Date.now() >= active.deadline) {
      finishRequest(active.id, { error: ZOOM_TIMEOUT_MESSAGE });
      return;
    }
    if (result.type === "zoom-confirmed" || (result.type === "zoom-result" && result.alreadyConfigured)) {
      if (validFlips(result.flips)) {
        syncFlips(result.flips, !!active.flipEdits);
        if (active.flipEdits) {
          active.confirmed = true;
          if (result.fov != null) setCameraFov(Number(result.fov));
        }
      }
    }
    if (result.type === "zoom-confirmed") {
      if (active.flipEdits) return;
      console.log(`[${deviceLabel} zoom] Configuration confirmed for FOV ${active.fov}`);
    } else if (result.type === "zoom-result" && (result.error || result.recovered || result.alreadyConfigured)) {
      finishRequest(active.id, result);
    }
  };

  const cancelZoom = () => {
    if (activeZoom.current) {
      const action = activeZoom.current.flipEdits ? "orientation change" : "zoom";
      finishRequest(activeZoom.current.id, { error: `Camera view closed during ${action}.` });
    }
    setFlips(null);
    setFlipEdits(NO_EDITS);
  };

  return {
    cameraMode: {
      admin: !!mode?.admin,
      switching: loadingMode,
      onLoading: () => {
        if (modeRef.current === mode) setLoadingMode(true);
      },
      onReady: () => {
        if (modeRef.current === mode) setLoadingMode(false);
      },
      onExit: () => switchMode(false),
    },
    zoomRequest,
    handleZoomResult,
    cancelZoom,
    isZoomPending: () => activeZoom.current !== null,
    zoomControls: {
      cameraFov,
      zoomBusy,
      zoomError,
      zoomAvailable,
      onZoomChange: fov => startRequest({ fov }),
      orientationBusy: !!zoomRequest?.flipEdits,
      orientationError,
      orientationDirty,
      orientation: flips?.map((value, index) => flipEdits[index] ?? value),
      onFlipChange: (index, value) => {
        if (!flips || !zoomAvailable || activeZoom.current) return;
        setFlipEdits(previous => {
          const next = [...previous];
          next[index] = value === flips[index] ? null : value;
          return next;
        });
      },
      onSaveOrientation: () => {
        if (orientationDirty) startRequest({ flipEdits });
      },
    },
  };
}
