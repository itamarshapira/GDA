import { useEffect, useRef, useState } from "react";

/**
 * Own the existing full Info read at dashboard/session level. The Info tab and
 * Camera Header share this result even if Info is hidden before the read ends.
 * No second SSID query, retry loop, or BLE characteristic implementation is added.
 */
export default function useDeviceInformation(device, readInformation, failureMessage) {
  const sessionRef = useRef(null);
  const [result, setResult] = useState(null);

  const refresh = async () => {
    // A tab press and an icon press can arrive before React renders the spinner.
    const session = sessionRef.current;
    if (!session?.active || session.pending ||
        session.device !== device || session.reader !== readInformation) return;

    session.pending = true;
    setResult(previous => ({
      refreshing: true,
      info: previous?.session === session ? previous.info : null,
      session,
    }));

    // Skip a deferred read on disconnect. Already-started native reads cannot be cancelled.
    await Promise.resolve();
    if (!session.active) {
      session.pending = false;
      return;
    }

    let info = null;
    try {
      info = await readInformation(device);
    } catch {
      // Handle a rejected read like the null returned by the BLE services.
    }
    session.pending = false;
    if (!session.active) return;
    setResult(previous => ({
      ...previous, refreshing: false, failed: !info,
      info: info ?? previous.info,
    }));
  };

  useEffect(() => {
    if (!device) {
      sessionRef.current = null;
      setResult(null);
      return;
    }

    // Effect replay reuses the initial read. Ordinary tab navigation keeps the session.
    let session = sessionRef.current;
    if (!session || session.device !== device || session.reader !== readInformation) {
      session = { device, reader: readInformation, active: true, pending: false };
      sessionRef.current = session;
      refresh();
    }
    session.active = true;
    return () => { session.active = false; };
  }, [device, readInformation]);

  // Hide the old device's data synchronously, before the next effect runs.
  const current = result?.session.device === device && result?.session.reader === readInformation
    ? result : null;
  return {
    info: current?.info || null,
    error: !device ? "No BLE device" : current?.failed ? failureMessage : null,
    refreshing: !!device && (!current || current.refreshing),
    refresh,
  };
}
