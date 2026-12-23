import { useEffect, useRef, useState } from "react";

const ZOOM_TIMEOUT_MS = 15000;
const ZOOM_TIMEOUT_MESSAGE = "Timed out waiting for camera configuration and video recovery.";

// Keep the request alive when the controls unmount but the camera stays open.
export default function useCameraZoom(wifiStatus, deviceLabel, session) {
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
      console.warn(`[${deviceLabel} zoom] FOV ${active.fov} failed after ${elapsed} ms: ${error}`);
    } else {
      setCameraFov(active.fov);
      const status = result.alreadyConfigured ? "already configured" : "video recovered";
      console.log(`[${deviceLabel} zoom] FOV ${active.fov} ${status} (${elapsed} ms total)`);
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
    console.log(`[${deviceLabel} zoom] Requested FOV ${fov}`);
  };

  useEffect(() => {
    // Detector also resets if its device changes without a dashboard unmount.
    // Keep request IDs increasing so a late result cannot finish a new request.
    if (session) {
      setZoomRequest(null);
      setCameraFov(null);
      setZoomError(null);
    }
    return () => {
      clearTimeout(activeZoom.current?.timer);
      activeZoom.current = null;
    };
  }, [session]);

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
      console.log(`[${deviceLabel} zoom] Configuration confirmed for FOV ${active.fov}`);
    } else if (result.type === "zoom-result" && (result.error || result.recovered || result.alreadyConfigured)) {
      finishZoom(active.id, result);
    }
  };

  const cancelZoom = () => {
    if (activeZoom.current) {
      finishZoom(activeZoom.current.id, { error: "Camera view closed during zoom." });
    }
  };

  return {
    zoomRequest,
    handleZoomResult,
    cancelZoom,
    isZoomPending: () => activeZoom.current !== null,
    zoomControls: {
      cameraFov,
      zoomBusy,
      zoomError,
      zoomAvailable,
      onZoomChange: handleZoomChange,
    },
  };
}
