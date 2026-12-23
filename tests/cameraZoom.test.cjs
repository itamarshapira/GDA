// Simulate the camera page and run the actual injected WebView scripts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, hooks, find, flush, deferred } = require("./testHarness.cjs");

const native = {
  StyleSheet: { create: styles => styles }, View: "View", Text: "Text",
  TouchableOpacity: "Button", ActivityIndicator: "Spinner",
};
const icons = { MaterialCommunityIcons: "Icon" };
const quiet = { log() {}, warn() {} };
const button = (tree, label) => find(tree, node =>
  node.type === "Button" && find(node, child => child.children.includes(label)));

function camera() {
  const h = hooks(), video = hooks(), timers = new Map();
  const wifiStatus = { status: "matched" };
  const globals = {
    console: quiet, Date: class extends Date { static now() { return 1000; } },
    setTimeout: (fn, ms) => { timers.set(ms, fn); return fn; },
    clearTimeout: fn => {
      for (const [ms, callback] of timers) if (fn === callback) timers.delete(ms);
    },
  };
  const useZoom = load("src/hooks/useCameraZoom.js", { react: h.react }, globals).default;
  const Control = load("src/components/Video/CameraZoomControl.jsx", {
    react: h.react, "react-native": native, "@expo/vector-icons": icons,
  }).default;
  const Video = load("src/components/Video/VideoStream.jsx", {
    react: video.react, "react-native": native, "@expo/vector-icons": icons,
    "react-native-webview": { WebView: "WebView" },
    "react-native-android-open-settings": {}, "expo-linear-gradient": {},
  }, globals).default;

  const calls = [], config = { FOV: "100", Width: 1280, Other: { keep: true } };
  const post = deferred();
  let web, frames = 20, sample;
  const page = {
    AbortController, Date: globals.Date,
    window: { ReactNativeWebView: { postMessage: data => web.onMessage({ nativeEvent: { data } }) } },
    document: { getElementById: id => id === "player" && ({
      getVideoPlaybackQuality: () => ({ totalVideoFrames: frames }),
    }) },
    setInterval: (fn, ms) => { assert.equal(ms, 500); sample = fn; return fn; },
    clearInterval: fn => { if (fn === sample) sample = undefined; },
    fetch: async (url, options = {}) => {
      calls.push({ url, ...options });
      if (options.method === "POST") return post.promise;
      return { ok: true, json: async () => ({ Media: { Video: config } }) };
    },
  };
  const render = () => {
    const zoom = h.render(() => useZoom(wifiStatus, "Detector"));
    const tree = video.render(() => Video({
      wifiStatus, zoomRequest: zoom.zoomRequest, onZoomResult: zoom.handleZoomResult,
    }));
    web = find(tree, node => node.type === "WebView").props;
    web.ref.current = { injectJavaScript: code => vm.runInNewContext(code, page) };
    const controls = Control(zoom.zoomControls);
    return {
      ...zoom, web, controls,
      inButton: button(controls, "ZOOM IN").props, outButton: button(controls, "ZOOM OUT").props,
    };
  };
  render();
  render().web.onLoadEnd();
  render();
  return {
    render, wifiStatus, timers, calls, config,
    frame: count => { frames = count; sample(); },
    sampling: () => !!sample,
    confirm: fov => post.resolve({ ok: true, json: async () => ({ Media: { Video: { FOV: fov } } }) }),
    unmount: () => { h.unmount(); video.unmount(); },
  };
}

test("Zoom requires matched Wi-Fi, reads the live page and skips an already configured FOV", async () => {
  const c = camera();
  for (const status of ["unknown", "disconnected"]) {
    c.wifiStatus.status = status;
    const { web, inButton, outButton } = c.render();
    assert(inButton.disabled && outButton.disabled);
    web.onLoad({ nativeEvent: { url: web.source.uri } });
    inButton.onPress();
    assert.equal(c.render().zoomRequest, null);
    assert.equal(c.calls.length, 0);
  }
  c.wifiStatus.status = "matched";
  const { web } = c.render();
  web.onLoad({ nativeEvent: { url: web.source.uri } });
  await flush();
  assert.equal(c.render().zoomControls.cameraFov, 100);
  c.render().outButton.onPress();
  assert.equal(c.render().zoomRequest.fov, 100);
  await flush();
  assert.equal(c.render().zoomRequest, null);
  assert.deepEqual(c.calls.map(call => [call.url, call.method]), [
    ["/config.cgi", undefined], ["/config.cgi", undefined],
  ]);
  assert(!c.sampling());
  c.unmount();
});

test("One POST preserves video settings and waits for confirmation, a pause and two advancing samples", async () => {
  const c = camera();
  const { web, inButton, outButton } = c.render();
  inButton.onPress();
  outButton.onPress();
  const busy = c.render();
  assert.equal(busy.zoomRequest.fov, 4);
  assert.equal(busy.zoomRequest.deadline, 16000);
  assert(busy.inButton.disabled && busy.outButton.disabled);
  assert(find(busy.controls, node => node.type === "Spinner"));
  await flush();
  assert.equal(c.calls.length, 2);
  assert.equal(c.calls[1].url, "/config.cgi");
  assert.equal(c.calls[1].method, "POST");
  assert.deepEqual(JSON.parse(c.calls[1].body), { Media: { Video: { ...c.config, FOV: "4" } } });
  c.confirm("4");
  await flush();
  for (const frames of [21, 22, 22, 23]) {
    c.frame(frames);
    assert(c.render().zoomControls.zoomBusy);
  }
  c.frame(24);
  const done = c.render();
  assert.equal(done.zoomControls.cameraFov, 4);
  assert(!done.inButton.disabled && !done.outButton.disabled);
  assert.equal(done.web.key, web.key);
  assert(!c.sampling() && !c.timers.has(15000));
  c.unmount();
});

test("Recovery before confirmation cannot mask mismatched configuration", async () => {
  const c = camera();
  c.render().inButton.onPress();
  c.render();
  await flush();
  for (const count of [20, 21, 22]) c.frame(count);
  assert(c.render().zoomControls.zoomBusy);
  c.confirm("100");
  await flush();
  const failed = c.render();
  assert.match(failed.zoomControls.zoomError, /does not match/);
  assert.equal(failed.zoomControls.cameraFov, null);
  assert(!c.sampling() && !failed.inButton.disabled);
  c.unmount();
});

test("Timeout aborts the page request, ignores stale results and clears timers on close", async () => {
  const c = camera();
  c.render().inButton.onPress();
  const first = c.render();
  await flush();
  c.timers.get(15000)();
  const failed = c.render();
  assert.match(failed.zoomControls.zoomError, /Timed out/);
  assert(c.calls[1].signal.aborted && !c.sampling());
  failed.inButton.onPress();
  const next = c.render();
  assert.equal(next.zoomControls.zoomError, null);
  assert.notEqual(next.zoomRequest.id, first.zoomRequest.id);
  next.handleZoomResult({ type: "zoom-result", id: first.zoomRequest.id, recovered: true });
  assert(c.render().zoomControls.zoomBusy);
  await flush();
  c.unmount();
  assert(c.calls.at(-1).signal.aborted && !c.sampling());
  assert.equal(c.timers.size, 0);
});

// Exercise the real dashboards and media controls, with unrelated tabs stubbed.
for (const source of [false, true]) {
  const prefix = source ? "Source" : "";
  const tabs = prefix + "Tabs", media = prefix + "MediaControl";
  test(tabs + " keeps zoom across ordinary tabs and cancels when the camera closes", async () => {
    const h = hooks(), m = hooks(), writes = [], timers = new Set();
    const globals = {
      console: quiet,
      setTimeout: fn => { timers.add(fn); return fn; },
      clearTimeout: fn => timers.delete(fn),
    };
    const useZoom = load("src/hooks/useCameraZoom.js", { react: h.react }, globals).default;
    const Dashboard = load("src/components/" + tabs + "/" + tabs + ".jsx", {
      react: h.react, "react-native": native, "expo-linear-gradient": {},
      "../../hooks/useCameraZoom": useZoom,
      "../../hooks/useDeviceInformation": () => ({ info: { ssid: "device" } }),
      "../../hooks/useWifiSsidDiagnostics": () => ({ status: "matched" }),
      "../../services/deviceInfoService": {}, "../../services/sourceDeviceInfoService": {},
      "../Video/VideoStream": "Video", "../AlertBanner/AlertBanner": {},
      "../HorizontalTabBar/HorizontalTabBar": "Bar",
      "./GenericAccess/GenericAccess": "Generic", "../Tabs/GenericAccess/GenericAccess": "Generic",
      "./DeviceSettings/DeviceSettings": "Settings", "./SourceSettings/SourceSettings": "Settings",
      "./SourceDiagnostics/SourceDiagnostics": "Diagnostics",
      ["./" + media + "/" + media]: "Media",
      ...Object.fromEntries(["DeviceInfo", "Environmental", "AlertNotification"].map(name =>
        ["./" + prefix + name + "/" + prefix + name, name])),
    }, globals).default;
    const Media = load("src/components/" + tabs + "/" + media + "/" + media + ".jsx", {
      react: m.react, "react-native": native, "@expo/vector-icons": icons,
      "../../Video/CameraZoomControl": "Zoom", "./SourceFunctionControl": "Functions",
      "../../../services/mediaControlService": {
        readMediaControlState: async () => 0, readAxisRaw: async () => null,
        writeMediaControlState: async (_, mode) => { writes.push(mode); return true; },
      },
    }, globals).default;
    let device = { id: "one" };
    const render = () => h.render(() => Dashboard({ device }));
    const select = label => button(render(), label).props.onPress();
    const video = () => find(render(), node => node.type === "Video")?.props;
    const controls = () => m.render(() => Media(find(render(), node => node.type === "Media").props));
    const zoom = () => find(controls(), node => node.type === "Zoom").props;
    const controlTab = source ? "Source Control" : "Device Control";

    select(controlTab);
    video().onZoomResult({ type: "camera-fov-read", success: true, video: { FOV: "100" } });
    assert.equal(zoom().cameraFov, 100);
    const before = controls();
    zoom().onZoomChange(4);
    if (!source) {
      await button(before, "Alignment").props.onPress();
      await button(before, "Zero Calibration").props.onPress();
      assert.deepEqual(writes, []);
    }
    const request = video().zoomRequest;
    assert.equal(request.fov, 4);
    select(source ? "Source Info" : "Device Info");
    assert.equal(video().zoomRequest, request);
    select("Settings");
    assert.equal(video(), undefined);
    assert.equal(timers.size, 0);
    select(controlTab);
    assert.equal(video().zoomRequest, null);
    assert.match(zoom().zoomError, /Camera view closed/);
    zoom().onZoomChange(100);
    if (source) {
      select("Diagnostics");
      assert.equal(video(), undefined);
    } else {
      device = { id: "two" };
      render();
      assert.equal(video().zoomRequest, null);
      assert.equal(zoom().zoomError, null);
      const oldZoom = zoom();
      const align = button(controls(), "Alignment").props.onPress();
      oldZoom.onZoomChange(4);
      assert.equal(video().zoomRequest, null);
      await align;
      await button(controls(), "Zero Calibration").props.onPress();
      assert.deepEqual(writes, [1, 2]);
    }
    assert.equal(timers.size, 0);
    m.unmount();
    h.unmount();
  });
}
