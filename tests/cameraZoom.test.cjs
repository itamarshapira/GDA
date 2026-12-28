// Simulate the camera page and run the actual injected WebView scripts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, hooks, find, flush, deferred } = require("./testHarness.cjs");

const native = {
  StyleSheet: { create: styles => styles }, View: "View", Text: "Text",
  TouchableOpacity: "Button", ActivityIndicator: "Spinner", Switch: "Switch",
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
      axis: index => find(controls, node => node.type === "Switch" &&
        node.props.accessibilityLabel === (index ? "Vertical Flip" : "Horizontal Flip"))?.props,
      save: button(controls, "Save")?.props,
      inButton: button(controls, "ZOOM IN").props, outButton: button(controls, "ZOOM OUT").props,
    };
  };
  render();
  render().web.onLoadEnd();
  render();
  return {
    render, wifiStatus, timers, calls, config, post,
    frame: count => { frames = count; sample(); },
    sampling: () => !!sample,
    confirm: fov => post.resolve({ ok: true, json: async () => ({ Media: { Video: { FOV: fov } } }) }),
    unmount: () => { h.unmount(); video.unmount(); },
  };
}

async function orientationCamera(flips = [false, false]) {
  const c = camera();
  c.config.Flips = flips;
  const { web } = c.render();
  web.onLoad({ nativeEvent: { url: web.source.uri } });
  await flush();
  return c;
}

test("Unknown or malformed orientation never becomes an editable false default", async () => {
  for (const invalid of [null, [false], [0, 1], [true, false, true]]) {
    const c = await orientationCamera(invalid);
    assert.equal(c.render().axis(0), undefined);
    assert.equal(c.render().save, undefined);
    assert.equal(c.calls.length, 1);
    c.unmount();
  }
});

for (const target of [[false, false], [true, false], [false, true], [true, true]]) {
  test("Both switches save in one POST and uninterrupted playback completes " + target, async () => {
    const initial = target.map(value => !value);
    const c = await orientationCamera(initial);
    const before = c.render();
    assert(before.save.disabled);
    for (const index of [0, 1]) {
      assert.equal(before.axis(index).value, initial[index]);
      before.axis(index).onValueChange(target[index]);
    }
    const draft = c.render();
    assert(!draft.save.disabled);
    assert.equal(c.calls.length, 1);
    Object.assign(c.config, { FOV: 4, TimeOverlay: "Black", ColorMode: "RGB" });
    draft.save.onPress();
    draft.save.onPress();
    draft.outButton.onPress();
    const busy = c.render();
    assert(busy.axis(0).disabled && busy.axis(1).disabled && busy.save.disabled);
    assert(busy.inButton.disabled && busy.outButton.disabled);
    assert(find(busy.controls, node => node.children.includes("Applying camera orientation...")));
    await flush();
    assert.equal(c.calls.length, 3);
    const post = c.calls[2];
    assert.equal(post.url, "/config.cgi");
    assert.equal(post.method, "POST");
    assert.equal(post.headers["Content-Type"], "text/plain;charset=UTF-8");
    assert.deepEqual(JSON.parse(post.body), { Media: { Video: { ...c.config, Flips: target } } });
    c.frame(21);
    c.frame(22);
    c.post.resolve({ ok: true, json: async () => JSON.parse(post.body) });
    await flush();
    c.frame(23);
    assert(c.render().zoomControls.orientationBusy);
    c.frame(24);
    const done = c.render();
    assert.equal(done.web.key, before.web.key);
    assert(!done.inButton.disabled && done.save.disabled);
    assert.deepEqual(done.zoomControls.orientation, target);
    assert.equal(done.zoomControls.cameraFov, 4);
    assert(!c.sampling() && !c.timers.has(15000));
    c.unmount();
  });
}

test("Merge only dirty axes, honor Wi-Fi and restart advancing samples after a stall", async () => {
  const c = await orientationCamera();
  c.render().axis(1).onValueChange(true);
  c.render().axis(1).onValueChange(false);
  assert(c.render().save.disabled);
  c.render().axis(0).onValueChange(true);
  c.config.Flips = [false, true];
  c.wifiStatus.status = "unknown";
  assert(c.render().save.disabled);
  c.render().save.onPress();
  assert.equal(c.render().zoomRequest, null);
  c.wifiStatus.status = "matched";
  c.render().save.onPress();
  c.render();
  await flush();
  const body = JSON.parse(c.calls[2].body);
  assert.deepEqual(body.Media.Video, { ...c.config, Flips: [true, true] });
  c.post.resolve({ ok: true, json: async () => body });
  await flush();
  for (const n of [21, 21, 22]) {
    c.frame(n);
    assert(c.render().zoomControls.zoomBusy);
  }
  c.frame(23);
  assert.equal(c.render().zoomRequest, null);
  assert(c.render().axis(1).value);
  c.unmount();
});

test("Latest GET can make a draft redundant, and zoom holds the same lock", async () => {
  const c = await orientationCamera();
  c.render().axis(1).onValueChange(true);
  const draft = c.render();
  draft.outButton.onPress();
  draft.save.onPress();
  assert.equal(c.render().zoomRequest.fov, 100);
  await flush();
  assert(!c.render().save.disabled);
  c.config.Flips = [true, true];
  c.render().save.onPress();
  c.render();
  await flush();
  assert.equal(c.render().zoomRequest, null);
  assert(c.render().save.disabled && c.render().axis(0).value);
  assert.equal(c.calls.length, 3);
  assert(c.calls.every(call => !call.method));
  c.unmount();
});

test("Invalid fresh GET, failed POST and mismatched response never confirm a draft", async () => {
  for (const failure of ["GET", "POST", "mismatch"]) {
    const c = await orientationCamera();
    c.render().axis(0).onValueChange(true);
    if (failure === "GET") c.config.Flips = [0, false];
    c.render().save.onPress();
    c.render();
    c.post.resolve({ ok: failure !== "POST", status: 500, json: async () => ({ Media: { Video: c.config } }) });
    await flush();
    assert.equal(c.calls.length, failure === "GET" ? 2 : 3);
    const done = c.render();
    assert(done.zoomControls.orientationError);
    assert(!done.save.disabled && !c.sampling());
    c.unmount();
  }
});

test("Confirmation survives a video timeout, and cancellation rejects a late reply", async () => {
  for (const confirmed of [true, false]) {
    const c = await orientationCamera();
    c.render().axis(0).onValueChange(true);
    c.render().save.onPress();
    const busy = c.render();
    await flush();
    if (confirmed) {
      c.post.resolve({ ok: true, json: async () => JSON.parse(c.calls[2].body) });
      await flush();
      c.timers.get(15000)();
      assert.match(c.render().zoomControls.orientationError, /Orientation saved.*unverified/);
      assert(c.render().axis(0).value && c.render().save.disabled);
    } else {
      busy.cancelZoom();
      assert.match(c.render().zoomControls.orientationError, /closed/);
      busy.handleZoomResult({ type: "zoom-confirmed", id: busy.zoomRequest.id, flips: [true, false] });
      assert.equal(c.render().axis(0), undefined);
    }
    assert(c.calls[2].signal.aborted && !c.sampling() && !c.timers.has(15000));
    c.unmount();
  }
});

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
    video().onZoomResult({ type: "camera-fov-read", success: true, video: { FOV: "4", Flips: [false, true] } });
    zoom().onFlipChange(0, true);
    const beforeFlip = controls();
    zoom().onSaveOrientation();
    assert.deepEqual(video().zoomRequest.flipEdits, [true, null]);
    if (!source) {
      await button(beforeFlip, "Alignment").props.onPress();
      await button(beforeFlip, "Zero Calibration").props.onPress();
      assert.deepEqual(writes, []);
    }
    select(source ? "Diagnostics" : "Settings");
    assert.equal(timers.size, 0);
    select(controlTab);
    assert.match(zoom().orientationError, /Camera view closed/);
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
